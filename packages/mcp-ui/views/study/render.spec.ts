import type { CardsPreviewSource, StudyData } from '../../src/contract';
import { NOT_STARTED, START_WAIT_MS } from '../shared/step-frame';
import { renderStudy, toStudyData } from './render';

const VERSION_ID = '01a25bfd-847a-7652-a645-18165e978143';
const DECK = { id: '01a25bfd-847a-7652-a645-000000000001', name: 'Spanish' };

const flashcard: CardsPreviewSource = {
  name: 'FLASH_CARD_GENERAL',
  code: { html: '<p id="front"></p>', css: 'p { margin: 0 }', js: 'function render() {}' },
  saved: { versionId: VERSION_ID, version: 1 },
};

const step = (id: string, label: string, show: 'ask' | 'note') => ({
  id,
  label,
  source: VERSION_ID,
  data: { front: label, back: `${label}!` },
  show,
});

/** The verb "ir": the middle step is due, the first and last are not. Then a card that is all new. */
const study: StudyData = {
  deck: DECK,
  total: 2,
  cards: [
    { id: 'card-ir', seed: 7, steps: [step('s1', 'yo', 'note'), step('s2', 'nosotros', 'ask'), step('s3', 'ellos', 'note')] },
    { id: 'card-dog', seed: 8, steps: [step('s4', 'el perro', 'ask'), step('s5', 'the dog', 'ask')] },
  ],
  sources: { [VERSION_ID]: flashcard },
};

describe('toStudyData', () => {
  it('should accept a study_cards result, and one with nothing due', () => {
    expect(toStudyData(study)).toEqual(study);

    const nothingDue = { deck: DECK, total: 0, cards: [], sources: {} };
    expect(toStudyData(nothingDue)).toEqual(nothingDue);
  });

  it('should keep only what the view reads', () => {
    const [first] = study.cards;
    const extra = {
      ...study,
      somethingElse: 'x',
      cards: [{ ...first, deckId: 'x', steps: first?.steps.map((each) => ({ ...each, position: 1 })) }],
      sources: { [VERSION_ID]: { ...flashcard, permissions: ['microphone'] } },
    };

    expect(toStudyData(extra)).toEqual({ ...study, cards: [first] });
  });

  const [card] = study.cards;
  const [first] = card?.steps ?? [];
  it.each([
    ['nothing', undefined],
    ['text', 'cards'],
    ['an empty object', {}],
    ['cards that are not a list', { ...study, cards: { 0: card } }],
    ['a deck without a name', { ...study, deck: { id: 'x' } }],
    ['no total', { deck: DECK, cards: study.cards, sources: study.sources }],
    ['a total smaller than the cards sent', { ...study, total: 1 }],
    ['a card with no id', { ...study, cards: [{ seed: 1, steps: [first] }] }],
    ['a card with no steps', { ...study, cards: [{ id: 'c', seed: 1, steps: [] }] }],
    ['a seed that is not a whole number', { ...study, cards: [{ ...card, seed: 1.5 }] }],
    ['a card whose steps are all notes', { ...study, cards: [{ ...card, steps: [first] }] }],
    ['a step with no id', { ...study, cards: [{ ...card, steps: [{ ...first, id: undefined }] }] }],
    ['a step that is neither asked nor a note', { ...study, cards: [{ ...card, steps: [{ ...first, show: 'hide' }] }] }],
    ['a step whose data is a list', { ...study, cards: [{ ...card, steps: [{ ...first, data: ['x'] }] }] }],
    ['a step drawn by code that was not sent', { ...study, cards: [{ ...card, steps: [{ ...first, source: 'gone' }] }] }],
    ['a step drawn by something every object has', { ...study, cards: [{ ...card, steps: [{ ...first, source: 'toString' }] }] }],
    ['code that is not a saved version', { ...study, sources: { [VERSION_ID]: { ...flashcard, saved: null } } }],
    ['code with a part missing', { ...study, sources: { [VERSION_ID]: { ...flashcard, code: { html: '', css: '' } } } }],
  ])('should refuse %s', (_name, value) => {
    expect(toStudyData(value)).toBeNull();
  });
});

describe('renderStudy', () => {
  let root: HTMLElement;
  let stop: () => void;

  const frames = (): HTMLIFrameElement[] => [...root.querySelectorAll('iframe')];
  const steps = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.step')];
  const names = (): string[] => steps().map((each) => each.querySelector('.step-name')?.textContent ?? '');
  const caption = (): string => root.querySelector('.caption')?.textContent ?? '';
  const status = (): string => root.querySelector('.status')?.textContent ?? '';
  const stepStatus = (index: number): HTMLElement => steps()[index]?.querySelector('.step-status') as HTMLElement;
  const button = (name: string): HTMLButtonElement => root.querySelector(`button.${name}`) as HTMLButtonElement;

  /** A message arriving at the view from the frame of the step at this place, counted from 0. */
  function fromStep(index: number, data: unknown): void {
    window.dispatchEvent(
      new MessageEvent('message', { data, source: frames()[index]?.contentWindow as never, origin: 'null' }),
    );
  }
  /** What the frame of the step at this place was told to draw: its init message. */
  function initOf(index: number): { mode?: string; seed?: number; data?: unknown } {
    const frame = frames()[index] as HTMLIFrameElement;
    const sent = vi.spyOn(frame.contentWindow as Window, 'postMessage');
    fromStep(index, { type: 'ready' });
    return (sent.mock.calls[0]?.[0] ?? {}) as { mode?: string };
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
    it('should say which card it shows, of how many, in which deck, as text', () => {
      stop = renderStudy(root, { ...study, deck: { ...DECK, name: '<b>Spanish</b>' } });

      expect(root.querySelector('h1')?.textContent).toBe('Study');
      expect(caption()).toBe('Card 1 of 2 · “<b>Spanish</b>”');
      expect(root.querySelector('.caption b')).toBeNull();
    });

    it('should say how many are due in all when not every due card was sent', () => {
      stop = renderStudy(root, { ...study, total: 9 });

      expect(caption()).toBe('Card 1 of 2 · “Spanish” · 9 due in all');
    });

    it('should say so when nothing is due, and draw no step', () => {
      stop = renderStudy(root, { deck: DECK, total: 0, cards: [], sources: {} });

      expect(root.querySelector('.message')?.textContent).toBe('Nothing is due in “Spanish”.');
      expect(frames()).toHaveLength(0);
    });

    it('should draw each step in a frame that may run scripts and nothing more', () => {
      stop = renderStudy(root, study);

      for (const frame of frames()) expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    });
  });

  describe('notes and steps to ask', () => {
    it('should show a note before the step being asked at once, and hide the note after it', () => {
      stop = renderStudy(root, study);

      expect(names()).toEqual(['Note · yo', 'nosotros']);
      expect(steps()[0]?.classList.contains('note')).toBe(true);
      expect(steps()[1]?.classList.contains('note')).toBe(false);
      expect(status()).toBe('Answer the step above.');
    });

    it('should show the note after the step once the step is answered', () => {
      stop = renderStudy(root, study);

      fromStep(1, { type: 'finish', score: 1 });

      expect(names()).toEqual(['Note · yo', 'nosotros', 'Note · ellos']);
      expect(stepStatus(1).textContent).toBe('Answered. The step reported 100% right.');
      expect(status()).toBe('The step that was due is answered.');
    });

    it('should draw a note with its answer and a step to ask as a question, both with the card seed', () => {
      stop = renderStudy(root, study);

      expect(initOf(0)).toMatchObject({ type: 'init', mode: 'context', seed: 7, data: { front: 'yo', back: 'yo!' } });
      expect(initOf(1)).toMatchObject({ type: 'init', mode: 'review', seed: 7 });
    });

    it('should not take a note saying it is answered as an answer', () => {
      stop = renderStudy(root, study);

      fromStep(0, { type: 'finish', score: 1 });

      expect(names()).toEqual(['Note · yo', 'nosotros']);
      expect(stepStatus(0).textContent).toBe('');
    });

    it('should ask the steps that are due one at a time, in order', () => {
      stop = renderStudy(root, study);
      button('next').click();

      expect(names()).toEqual(['Step 1 of 2 · el perro']);

      fromStep(0, { type: 'finish', score: null });

      expect(names()).toEqual(['Step 1 of 2 · el perro', 'Step 2 of 2 · the dog']);
      expect(stepStatus(0).textContent).toBe('Answered.');
      expect(status()).toBe('Answer the step above.');

      fromStep(1, { type: 'finish', score: 0.5 });

      expect(stepStatus(1).textContent).toBe('Answered. The step reported 50% right.');
      expect(status()).toBe('Every step that was due is answered.');
    });

    it('should show a note between two steps to ask with the second one, once the first is answered', () => {
      const between: StudyData = {
        ...study,
        total: 1,
        cards: [{ id: 'c', seed: 1, steps: [step('a', 'first', 'ask'), step('b', 'middle', 'note'), step('c', 'last', 'ask')] }],
      };
      stop = renderStudy(root, between);

      expect(names()).toEqual(['Step 1 of 2 · first']);

      fromStep(0, { type: 'finish', score: 1 });

      expect(names()).toEqual(['Step 1 of 2 · first', 'Note · middle', 'Step 2 of 2 · last']);
      expect(status()).toBe('Answer the step above.');
    });

    it('should count a step as answered once, whatever it says after', () => {
      stop = renderStudy(root, study);
      button('next').click();

      fromStep(0, { type: 'finish', score: 1 });
      fromStep(0, { type: 'finish', score: 0 });

      expect(steps()).toHaveLength(2);
      expect(stepStatus(0).textContent).toBe('Answered. The step reported 100% right.');
    });
  });

  describe('moving between cards', () => {
    it('should go to the next card and back, each from its first step', () => {
      stop = renderStudy(root, study);
      fromStep(1, { type: 'finish', score: 1 });

      button('next').click();
      expect(caption()).toBe('Card 2 of 2 · “Spanish”');
      expect(names()).toEqual(['Step 1 of 2 · el perro']);
      expect(button('next').disabled).toBe(true);

      button('previous').click();
      expect(caption()).toBe('Card 1 of 2 · “Spanish”');
      expect(names()).toEqual(['Note · yo', 'nosotros']);
      expect(button('previous').disabled).toBe(true);
    });

    it('should start the card again from its first step', () => {
      stop = renderStudy(root, study);
      fromStep(1, { type: 'finish', score: 1 });

      button('start-over').click();

      expect(names()).toEqual(['Note · yo', 'nosotros']);
      expect(status()).toBe('Answer the step above.');
    });

    it('should hide Previous and Next when there is one card', () => {
      stop = renderStudy(root, { ...study, total: 1, cards: study.cards.slice(0, 1) });

      expect(button('previous').hidden).toBe(true);
      expect(button('next').hidden).toBe(true);
    });

    it('should stop listening to the steps of a card that is no longer on screen', () => {
      stop = renderStudy(root, study);
      const oldFrame = frames()[1]?.contentWindow;
      const oldStatus = stepStatus(1);
      const stopped = vi.spyOn(AbortController.prototype, 'abort');
      button('next').click();
      // Both steps of the first card were told to stop listening.
      expect(stopped).toHaveBeenCalledTimes(2);
      // And their wait-to-start timers are gone: the old step is never told it did not start.
      vi.advanceTimersByTime(START_WAIT_MS);
      expect(oldStatus.textContent).toBe('');
      stopped.mockRestore();

      window.dispatchEvent(
        new MessageEvent('message', { data: { type: 'finish', score: 1 }, source: oldFrame as never, origin: 'null' }),
      );

      expect(names()).toEqual(['Step 1 of 2 · el perro']);
    });
  });

  describe('stopping', () => {
    it('should stop every step on screen: no listener and no wait-to-start timer is left', () => {
      stop = renderStudy(root, study);
      const waiting = stepStatus(1);
      const stopped = vi.spyOn(AbortController.prototype, 'abort');

      stop();
      vi.advanceTimersByTime(START_WAIT_MS);

      expect(stopped).toHaveBeenCalledTimes(2);
      expect(waiting.textContent).toBe('');
      stopped.mockRestore();
    });
  });

  describe('a step that goes wrong', () => {
    it('should show the error under the step whose code failed', () => {
      stop = renderStudy(root, study);

      fromStep(1, { type: 'error', message: 'data.front is undefined' });

      expect(stepStatus(1).textContent).toBe("This step's code failed: data.front is undefined");
      expect(stepStatus(1).classList.contains('status-error')).toBe(true);
    });

    it('should say so when a step never starts', () => {
      stop = renderStudy(root, study);

      vi.advanceTimersByTime(START_WAIT_MS);

      expect(stepStatus(1).textContent).toBe(NOT_STARTED);
    });
  });
});
