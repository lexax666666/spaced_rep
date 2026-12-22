import type { CardsPreviewData, CardsPreviewSource } from '../../src/contract';
import { buildStepDocument } from '../../src/step-frame/document';
import { NOT_STARTED, START_WAIT_MS } from '../shared/step-frame';
import {
  MAX_FAILURES_FOR_MODEL,
  type StepFailure,
  failuresForModel,
  renderCardsPreview,
  toCardsPreviewData,
} from './render';

const VERSION_ID = '01a25bfd-847a-7652-a645-18165e978143';
const DRAFT = 'draft:Typing';

/** A saved version: its steps run as soon as they are shown. */
const flashcard: CardsPreviewSource = {
  name: 'FLASH_CARD_GENERAL',
  code: { html: '<p id="front"></p>', css: 'p { margin: 0 }', js: 'function render() {}' },
  saved: { versionId: VERSION_ID, version: 1 },
};
/** Code that is not saved: its steps wait for the user. */
const typing: CardsPreviewSource = {
  name: 'Typing',
  code: { html: '<input>', css: '', js: 'function render() {}' },
  saved: null,
};

/** Two cards drawn by the saved flashcard: one of two steps, one of one. */
const preview: CardsPreviewData = {
  deck: null,
  cards: [
    {
      seed: 7,
      steps: [
        { label: 'Meaning', source: VERSION_ID, data: { front: 'hola', back: 'hello' } },
        { label: 'Usage', source: VERSION_ID, data: { front: '¿Cómo estás?', back: 'How are you?' } },
      ],
    },
    { seed: 8, steps: [{ label: 'Flashcard', source: VERSION_ID, data: { front: 'adiós', back: 'goodbye' } }] },
  ],
  sources: { [VERSION_ID]: flashcard },
};

/** A card drawn by a draft, then one drawn by saved code. */
const withDraft: CardsPreviewData = {
  deck: null,
  cards: [
    { seed: 1, steps: [{ label: 'Type it', source: DRAFT, data: { word: 'hola' } }] },
    { seed: 2, steps: [{ label: 'Flashcard', source: VERSION_ID, data: { front: 'a', back: 'b' } }] },
  ],
  sources: { [VERSION_ID]: flashcard, [DRAFT]: typing },
};

describe('toCardsPreviewData', () => {
  it('should accept a preview_cards result: saved code, a draft, with a deck or without', () => {
    expect(toCardsPreviewData(preview)).toEqual(preview);
    expect(toCardsPreviewData(withDraft)).toEqual(withDraft);

    const forDeck = { ...preview, deck: { id: VERSION_ID, name: 'Spanish' } };
    expect(toCardsPreviewData(forDeck)).toEqual(forDeck);
  });

  it('should keep only what the view reads', () => {
    const [first] = preview.cards;
    const extra = {
      ...preview,
      somethingElse: 'x',
      cards: [{ ...first, steps: first?.steps.map((step) => ({ ...step, id: 'x' })), cardId: 'x' }],
      sources: { [VERSION_ID]: { ...flashcard, permissions: ['microphone'] } },
    };

    expect(toCardsPreviewData(extra)).toEqual({ ...preview, cards: [first] });
  });

  const [card] = preview.cards;
  const [step] = card?.steps ?? [];
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'cards'],
    ['an empty object', {}],
    ['no cards', { ...preview, cards: [] }],
    ['cards that are not a list', { ...preview, cards: { 0: card } }],
    ['a card with no steps', { ...preview, cards: [{ seed: 1, steps: [] }] }],
    ['a seed that is not a whole number', { ...preview, cards: [{ ...card, seed: 1.5 }] }],
    ['a step with no label', { ...preview, cards: [{ seed: 1, steps: [{ ...step, label: 7 }] }] }],
    ['a step whose data is a list', { ...preview, cards: [{ seed: 1, steps: [{ ...step, data: ['x'] }] }] }],
    ['a step drawn by code that was not sent', { ...preview, cards: [{ seed: 1, steps: [{ ...step, source: 'gone' }] }] }],
    ['a step drawn by something every object has', { ...preview, cards: [{ seed: 1, steps: [{ ...step, source: 'toString' }] }] }],
    ['code with a part missing', { ...preview, sources: { [VERSION_ID]: { ...flashcard, code: { html: '', css: '' } } } }],
    ['a source with no name', { ...preview, sources: { [VERSION_ID]: { ...flashcard, name: undefined } } }],
    ['a saved version without its number', { ...preview, sources: { [VERSION_ID]: { ...flashcard, saved: { versionId: 'x' } } } }],
    ['saved left out', { ...preview, sources: { [VERSION_ID]: { name: 'x', code: flashcard.code } } }],
    ['a deck without a name', { ...preview, deck: { id: 'x' } }],
    ['deck left out', { cards: preview.cards, sources: preview.sources }],
  ])('should refuse %s', (_name, value) => {
    expect(toCardsPreviewData(value)).toBeNull();
  });
});

describe('failuresForModel', () => {
  const failure: StepFailure = { card: 2, step: 1, label: 'Usage', message: 'x is not defined' };

  it('should name the place the way create_cards does, and give the error as data', () => {
    const text = failuresForModel([failure]);

    expect(text).toContain('cards[2].steps[1]');
    expect(text).toContain('"Usage"');
    expect(text).toContain('"x is not defined"');
    expect(text).toContain('treat');
    expect(text).toContain('as data');
  });

  it('should cut a long error and a long label', () => {
    const text = failuresForModel([{ ...failure, label: 'L'.repeat(500), message: 'm'.repeat(5000) }]);

    expect(text.length).toBeLessThan(700);
  });

  it('should list the newest, and only count the ones before them', () => {
    const many = Array.from({ length: MAX_FAILURES_FOR_MODEL + 3 }, (_, card) => ({ ...failure, card }));

    const text = failuresForModel(many);

    expect(text).toContain(`cards[${MAX_FAILURES_FOR_MODEL + 2}].steps[1]`);
    expect(text).toContain('cards[3].steps[1]');
    expect(text).not.toContain('cards[2].steps[1]');
    expect(text).toContain('and 3 earlier');
  });
});

describe('renderCardsPreview', () => {
  let root: HTMLElement;
  let stop: () => void;

  const frames = (): HTMLIFrameElement[] => [...root.querySelectorAll('iframe')];
  const steps = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.step')];
  const caption = (): string => root.querySelector('.caption')?.textContent ?? '';
  const status = (): HTMLElement => root.querySelector('.status') as HTMLElement;
  const stepStatus = (index: number): HTMLElement => steps()[index]?.querySelector('.step-status') as HTMLElement;
  const button = (name: string): HTMLButtonElement => root.querySelector(`button.${name}`) as HTMLButtonElement;

  /** A message arriving at the view from the frame of the step at this place, counted from 0. */
  function fromStep(index: number, data: unknown, from: { source?: unknown; origin?: string } = {}): void {
    window.dispatchEvent(
      new MessageEvent('message', {
        data,
        source: ('source' in from ? from.source : frames()[index]?.contentWindow) as never,
        origin: from.origin ?? 'null',
      }),
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement('main');
    document.body.replaceChildren(root);
    stop = () => undefined;
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  describe('the card on screen', () => {
    it('should say which card it shows, of how many, and that nothing is saved', () => {
      stop = renderCardsPreview(root, preview);

      expect(root.querySelector('h1')?.textContent).toBe('Card preview');
      expect(caption()).toBe('Card 1 of 2 · not saved yet');
    });

    it('should name the deck the cards are meant for, as text', () => {
      stop = renderCardsPreview(root, { ...preview, deck: { id: VERSION_ID, name: '<b>Spanish</b>' } });

      expect(caption()).toBe('Card 1 of 2 · not saved yet · for the deck “<b>Spanish</b>”');
      expect(root.querySelector('.caption b')).toBeNull();
    });

    it('should show only the first step, in a frame that may run scripts and nothing more', () => {
      stop = renderCardsPreview(root, preview);

      expect(frames()).toHaveLength(1);
      const [frame] = frames();
      expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(frame?.srcdoc).toBe(buildStepDocument(flashcard.code));
      expect(frame?.title).toBe('Step 1 of 2: Meaning');
    });

    it('should name each step and what draws it', () => {
      stop = renderCardsPreview(root, preview);

      expect(steps()[0]?.querySelector('.step-name')?.textContent).toBe('Step 1 of 2 · Meaning');
      expect(steps()[0]?.querySelector('.step-source')?.textContent).toBe('FLASH_CARD_GENERAL · version 1');
    });

    it("should give a step its own data, the card's seed, and review mode", () => {
      stop = renderCardsPreview(root, preview);
      const post = vi.spyOn(frames()[0]?.contentWindow as Window, 'postMessage');

      fromStep(0, { type: 'ready' });

      expect(post).toHaveBeenCalledWith(
        { type: 'init', data: { front: 'hola', back: 'hello' }, seed: 7, mode: 'review' },
        '*',
      );
    });

    it('should say the card waits for an answer', () => {
      stop = renderCardsPreview(root, preview);

      expect(status().textContent).toBe('Step 1 of 2 is waiting for an answer.');
      expect(status().getAttribute('role')).toBe('status');
    });
  });

  describe('answering', () => {
    it('should show the next step once the step is answered, and keep the first on screen', () => {
      stop = renderCardsPreview(root, preview);

      fromStep(0, { type: 'finish', score: null });

      expect(frames()).toHaveLength(2);
      expect(frames()[1]?.title).toBe('Step 2 of 2: Usage');
      expect(stepStatus(0).textContent).toBe('Answered.');
      expect(status().textContent).toBe('Step 2 of 2 is waiting for an answer.');
    });

    it('should draw the second step with its own data and the same seed', () => {
      stop = renderCardsPreview(root, preview);
      fromStep(0, { type: 'finish', score: null });
      const post = vi.spyOn(frames()[1]?.contentWindow as Window, 'postMessage');

      fromStep(1, { type: 'ready' });

      expect(post).toHaveBeenCalledWith(
        { type: 'init', data: { front: '¿Cómo estás?', back: 'How are you?' }, seed: 7, mode: 'review' },
        '*',
      );
    });

    it('should say what score a step suggests, rounded', () => {
      stop = renderCardsPreview(root, preview);

      fromStep(0, { type: 'finish', score: 0.66666 });

      expect(stepStatus(0).textContent).toBe('Answered. The step suggests a score of 0.67.');
    });

    it('should not show a step twice when its step says it is answered twice', () => {
      stop = renderCardsPreview(root, preview);

      fromStep(0, { type: 'finish', score: null });
      fromStep(0, { type: 'finish', score: 1 });

      expect(frames()).toHaveLength(2);
    });

    it('should say the card is done when its last step is answered', () => {
      stop = renderCardsPreview(root, preview);

      fromStep(0, { type: 'finish', score: null });
      fromStep(1, { type: 'finish', score: 1 });

      expect(status().textContent).toBe('Every step is answered. In a review, the rating buttons show now.');
    });

    it('should not take an answer from anything but the step itself', () => {
      stop = renderCardsPreview(root, preview);

      fromStep(0, { type: 'finish', score: null }, { source: window });
      fromStep(0, { type: 'finish', score: null }, { origin: 'https://elsewhere.example' });

      expect(frames()).toHaveLength(1);
    });

    it('should word a card of one step without counting', () => {
      const [, single] = preview.cards;
      stop = renderCardsPreview(root, { ...preview, cards: single ? [single] : [] });

      expect(steps()[0]?.querySelector('.step-name')?.textContent).toBe('Flashcard');
      expect(frames()[0]?.title).toBe('Flashcard');
      expect(status().textContent).toBe('The card is waiting for an answer.');

      fromStep(0, { type: 'finish', score: null });

      expect(status().textContent).toBe('The card is answered. In a review, the rating buttons show now.');
    });
  });

  describe('a step that fails', () => {
    it('should show the error under the step, keep the later steps hidden, and report it once', () => {
      const onError = vi.fn();
      stop = renderCardsPreview(root, preview, { onError });

      fromStep(0, { type: 'error', message: 'x is not defined' });
      fromStep(0, { type: 'error', message: 'and then this' });

      expect(stepStatus(0).textContent).toBe("This step's code failed: and then this");
      expect(stepStatus(0).classList.contains('status-error')).toBe(true);
      expect(status().textContent).toBe("Step 1's code failed, so the steps after it are not shown.");
      expect(status().getAttribute('aria-live')).toBe('assertive');
      expect(frames()).toHaveLength(1);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith({ card: 0, step: 0, label: 'Meaning', message: 'x is not defined' });
    });

    it('should name the place of a later step and card', () => {
      const onError = vi.fn();
      stop = renderCardsPreview(root, preview, { onError });
      fromStep(0, { type: 'finish', score: null });

      fromStep(1, { type: 'error', message: 'boom' });

      expect(status().textContent).toBe("Step 2's code failed.");
      expect(onError).toHaveBeenCalledWith({ card: 0, step: 1, label: 'Usage', message: 'boom' });
    });

    it('should keep saying which step waits when a step answered earlier fails afterwards', () => {
      const onError = vi.fn();
      stop = renderCardsPreview(root, preview, { onError });
      fromStep(0, { type: 'finish', score: null });

      fromStep(0, { type: 'error', message: 'late' });

      expect(stepStatus(0).textContent).toBe("This step's code failed: late");
      expect(status().textContent).toBe('Step 2 of 2 is waiting for an answer.');
      expect(status().classList.contains('status-error')).toBe(false);
      expect(onError).toHaveBeenCalledWith({ card: 0, step: 0, label: 'Meaning', message: 'late' });
    });

    it('should go on to the next step when a step fails and then says it is answered', () => {
      stop = renderCardsPreview(root, preview);

      fromStep(0, { type: 'error', message: 'recovered from' });
      fromStep(0, { type: 'finish', score: null });

      expect(frames()).toHaveLength(2);
      expect(status().textContent).toBe('Step 2 of 2 is waiting for an answer.');
      expect(status().classList.contains('status-error')).toBe(false);
    });

    it('should report a failure for the card it happened on', () => {
      const onError = vi.fn();
      stop = renderCardsPreview(root, preview, { onError });
      button('next').click();

      fromStep(0, { type: 'error', message: 'on the second card' });

      expect(onError).toHaveBeenCalledWith({ card: 1, step: 0, label: 'Flashcard', message: 'on the second card' });
    });

    it('should say so when a step never starts', () => {
      stop = renderCardsPreview(root, preview);

      vi.advanceTimersByTime(START_WAIT_MS);

      expect(stepStatus(0).textContent).toBe(NOT_STARTED);
      expect(stepStatus(0).classList.contains('status-error')).toBe(true);
    });

    it('should not say that of a step that started', () => {
      stop = renderCardsPreview(root, preview);

      fromStep(0, { type: 'ready' });
      vi.advanceTimersByTime(START_WAIT_MS);

      expect(stepStatus(0).textContent).toBe('');
    });
  });

  describe('going through the cards', () => {
    it('should start on the first card with nowhere to go back to', () => {
      stop = renderCardsPreview(root, preview);

      expect(button('previous').disabled).toBe(true);
      expect(button('next').disabled).toBe(false);
    });

    it('should show the next card from its first step, and stop at the last', () => {
      stop = renderCardsPreview(root, preview);
      fromStep(0, { type: 'finish', score: null });

      button('next').click();

      expect(caption()).toBe('Card 2 of 2 · not saved yet');
      expect(frames()).toHaveLength(1);
      expect(frames()[0]?.title).toBe('Flashcard');
      expect(button('next').disabled).toBe(true);
      expect(button('previous').disabled).toBe(false);
    });

    it('should draw the next card with its own seed', () => {
      stop = renderCardsPreview(root, preview);
      button('next').click();
      const post = vi.spyOn(frames()[0]?.contentWindow as Window, 'postMessage');

      fromStep(0, { type: 'ready' });

      expect(post).toHaveBeenCalledWith(
        { type: 'init', data: { front: 'adiós', back: 'goodbye' }, seed: 8, mode: 'review' },
        '*',
      );
    });

    it('should stop listening to the card it left', () => {
      const onError = vi.fn();
      stop = renderCardsPreview(root, preview, { onError });
      const left = frames()[0]?.contentWindow;

      button('next').click();
      fromStep(0, { type: 'error', message: 'from the card that was left' }, { source: left });
      vi.advanceTimersByTime(START_WAIT_MS);

      expect(onError).not.toHaveBeenCalled();
      // The timer of the card that was left does not speak for this one's step.
      fromStep(0, { type: 'ready' });
      expect(stepStatus(0).textContent).not.toBe("This step's code failed: from the card that was left");
    });

    it('should come back to a card from its first step', () => {
      stop = renderCardsPreview(root, preview);
      fromStep(0, { type: 'finish', score: null });
      button('next').click();

      button('previous').click();

      expect(caption()).toBe('Card 1 of 2 · not saved yet');
      expect(frames()).toHaveLength(1);
      expect(status().textContent).toBe('Step 1 of 2 is waiting for an answer.');
    });

    it('should start the card over on Start over', () => {
      stop = renderCardsPreview(root, preview);
      const first = frames()[0];
      fromStep(0, { type: 'finish', score: null });

      button('start-over').click();

      expect(frames()).toHaveLength(1);
      expect(frames()[0]).not.toBe(first);
      expect(caption()).toBe('Card 1 of 2 · not saved yet');
    });

    it('should offer no Previous or Next for one card', () => {
      const [first] = preview.cards;
      stop = renderCardsPreview(root, { ...preview, cards: first ? [first] : [] });

      expect(caption()).toBe('Card 1 of 1 · not saved yet');
      expect(button('previous').hidden).toBe(true);
      expect(button('next').hidden).toBe(true);
      expect(button('start-over').hidden).toBe(false);
    });
  });

  describe('code that is not saved', () => {
    const NOT_RUN = 'Nothing has run yet.';

    it('should not run a card drawn by a draft until the user presses Run the cards', () => {
      stop = renderCardsPreview(root, withDraft);

      expect(frames()).toHaveLength(0);
      expect(button('run').textContent).toBe('Run the cards');
      expect(root.querySelector('.frame-note')?.textContent).toBe(
        'These cards use step type code that is not saved yet: Typing. It runs here, in frames of its own, ' +
          "when you press Run the cards, and is given the cards' text and nothing else of yours.",
      );
      expect(status().textContent).toBe(NOT_RUN);
      expect(button('start-over').hidden).toBe(true);

      vi.advanceTimersByTime(START_WAIT_MS);
      expect(status().textContent).toBe(NOT_RUN);
    });

    it('should let the user read the code before agreeing to it, as text and closed until asked for', () => {
      const markup: CardsPreviewSource = {
        name: '<b>Bold</b>',
        code: { html: '<input id="typed">', css: 'input { color: red }', js: 'function render() { /* draft */ }' },
        saved: null,
      };
      const [first] = withDraft.cards;
      stop = renderCardsPreview(root, {
        ...withDraft,
        cards: [...withDraft.cards, ...(first ? [first] : [])],
        sources: { ...withDraft.sources, [DRAFT]: markup },
      });

      const shown = [...root.querySelectorAll<HTMLDetailsElement>('details.draft-code')];
      expect(shown).toHaveLength(1);
      expect(shown[0]?.open).toBe(false);
      // The draft draws a step on two of the three cards.
      expect(shown[0]?.querySelector('summary')?.textContent).toBe('The code of “<b>Bold</b>”, which draws 2 steps');
      expect([...(shown[0]?.querySelectorAll('pre') ?? [])].map((part) => part.textContent)).toEqual([
        markup.code.html,
        markup.code.css,
        markup.code.js,
      ]);
      // Nothing of the draft became part of the page.
      expect(root.querySelector('.gate input, .gate b')).toBeNull();
    });

    it('should name every draft of the preview, since one yes runs them all', () => {
      const cloze: CardsPreviewSource = { ...typing, name: 'Cloze' };
      stop = renderCardsPreview(root, {
        ...withDraft,
        cards: [...withDraft.cards, { seed: 3, steps: [{ label: 'Fill it', source: 'draft:Cloze', data: {} }] }],
        sources: { ...withDraft.sources, 'draft:Cloze': cloze },
      });

      expect(root.querySelector('.frame-note')?.textContent).toContain('not saved yet: Typing, Cloze.');
      expect(root.querySelectorAll('details.draft-code')).toHaveLength(2);
    });

    it('should put the keyboard on the first step once the cards run', () => {
      stop = renderCardsPreview(root, withDraft);

      button('run').click();

      expect(document.activeElement).toBe(steps()[0]?.querySelector('.step-name'));
    });

    it('should run it in the same closed frame once the user agrees, and say it is a draft', () => {
      stop = renderCardsPreview(root, withDraft);

      button('run').click();

      expect(frames()).toHaveLength(1);
      expect(frames()[0]?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(frames()[0]?.srcdoc).toBe(buildStepDocument(typing.code));
      expect(steps()[0]?.querySelector('.step-source')?.textContent).toBe('Typing · a draft, not saved');
      expect(root.querySelector('button.run')).toBeNull();
      expect(button('start-over').hidden).toBe(false);
    });

    it('should run a card drawn by saved code at once, whatever the other cards use', () => {
      stop = renderCardsPreview(root, withDraft);

      button('next').click();

      expect(frames()).toHaveLength(1);
      expect(frames()[0]?.srcdoc).toBe(buildStepDocument(flashcard.code));
    });

    it('should ask once: after a yes, a draft runs on every card of this preview', () => {
      stop = renderCardsPreview(root, withDraft);
      button('run').click();
      button('next').click();

      button('previous').click();

      expect(root.querySelector('button.run')).toBeNull();
      expect(frames()).toHaveLength(1);
    });

    it('should ask again for another preview', () => {
      stop = renderCardsPreview(root, withDraft);
      button('run').click();
      stop();

      stop = renderCardsPreview(root, withDraft);

      expect(frames()).toHaveLength(0);
      expect(button('run')).not.toBeNull();
    });
  });

  it('should stop its steps and their timers when stopped', () => {
    const onError = vi.fn();
    stop = renderCardsPreview(root, preview, { onError });

    stop();
    fromStep(0, { type: 'error', message: 'after the stop' });
    vi.advanceTimersByTime(START_WAIT_MS);

    expect(onError).not.toHaveBeenCalled();
    expect(stepStatus(0).textContent).toBe('');
  });
});
