import type { CardsPreviewSource, StudyData } from '../../src/contract';
import { NOT_STARTED, START_WAIT_MS } from '../shared/step-frame';
import { type CardOutcome, type CardRatings, renderStudy, suggestedRating, toStudyData } from './render';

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

describe('suggestedRating', () => {
  it.each([
    [null, null],
    [0, 'AGAIN'],
    [0.49, 'AGAIN'],
    [0.5, 'HARD'],
    [0.89, 'HARD'],
    [0.9, 'GOOD'],
    [1, 'GOOD'],
  ])('should read a score of %s as %s, and never as Easy', (score, rating) => {
    expect(suggestedRating(score)).toBe(rating);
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
  const ratingButtons = (index: number): HTMLButtonElement[] => [
    ...(steps()[index]?.querySelectorAll<HTMLButtonElement>('button.rating') ?? []),
  ];
  const chosen = (index: number): string[] =>
    ratingButtons(index)
      .filter((each) => each.getAttribute('aria-pressed') === 'true')
      .map((each) => each.textContent ?? '');
  /** The user presses a rating under the step at this place. */
  const rate = (index: number, rating: 'again' | 'hard' | 'good' | 'easy'): void =>
    (steps()[index]?.querySelector(`button.rating-${rating}`) as HTMLButtonElement).click();
  /** Whoever takes a card's ratings, answering the same way every time. */
  const rated = (outcome: CardOutcome) =>
    vi.fn<(ratings: CardRatings) => Promise<CardOutcome>>().mockResolvedValue(outcome);
  /** Lets the promise a rating was handed over with settle. */
  const settle = async (): Promise<void> => {
    await Promise.resolve();
    await Promise.resolve();
  };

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

    it('should show the note after the step once the step is answered, before it is rated', () => {
      stop = renderStudy(root, study);

      fromStep(1, { type: 'finish', score: 1 });

      expect(names()).toEqual(['Note · yo', 'nosotros', 'Note · ellos']);
      expect(stepStatus(1).textContent).toBe('Answered. The step reported 100% right.');
      expect(status()).toBe('Rate the step above: how well did you know it?');
    });

    it('should draw a note with its answer and a step to ask as a question, both with the card seed', () => {
      stop = renderStudy(root, study);

      expect(initOf(0)).toMatchObject({ type: 'init', mode: 'context', seed: 7, data: { front: 'yo', back: 'yo!' } });
      expect(initOf(1)).toMatchObject({ type: 'init', mode: 'review', seed: 7 });
    });

    it('should not take a note saying it is answered as an answer, and never ask for its rating', () => {
      stop = renderStudy(root, study);

      fromStep(0, { type: 'finish', score: 1 });

      expect(names()).toEqual(['Note · yo', 'nosotros']);
      expect(stepStatus(0).textContent).toBe('');
      expect(ratingButtons(0)).toHaveLength(0);
    });

    it('should ask the next step that is due only once the one before it is rated', () => {
      stop = renderStudy(root, study);
      button('next').click();

      expect(names()).toEqual(['Step 1 of 2 · el perro']);

      fromStep(0, { type: 'finish', score: null });

      // Answered but not rated: the second step waits.
      expect(names()).toEqual(['Step 1 of 2 · el perro']);
      expect(stepStatus(0).textContent).toBe('Answered.');
      expect(status()).toBe('Rate the step above: how well did you know it?');

      rate(0, 'good');

      expect(names()).toEqual(['Step 1 of 2 · el perro', 'Step 2 of 2 · the dog']);
      expect(status()).toBe('Answer the step above.');

      fromStep(1, { type: 'finish', score: 0.5 });
      rate(1, 'hard');

      expect(stepStatus(1).textContent).toBe('Answered. The step reported 50% right.');
      expect(status()).toBe('Every step that was due is rated.');
    });

    it('should show a note between two steps to ask once the first is answered, and the second once it is rated', () => {
      const between: StudyData = {
        ...study,
        total: 1,
        cards: [{ id: 'c', seed: 1, steps: [step('a', 'first', 'ask'), step('b', 'middle', 'note'), step('c', 'last', 'ask')] }],
      };
      stop = renderStudy(root, between);

      expect(names()).toEqual(['Step 1 of 2 · first']);

      fromStep(0, { type: 'finish', score: 1 });

      expect(names()).toEqual(['Step 1 of 2 · first', 'Note · middle']);

      rate(0, 'good');

      expect(names()).toEqual(['Step 1 of 2 · first', 'Note · middle', 'Step 2 of 2 · last']);
      expect(status()).toBe('Answer the step above.');
    });

    it('should count a step as answered once, whatever it says after', () => {
      stop = renderStudy(root, study);
      button('next').click();

      fromStep(0, { type: 'finish', score: 1 });
      fromStep(0, { type: 'finish', score: 0 });

      expect(stepStatus(0).textContent).toBe('Answered. The step reported 100% right.');
      expect(ratingButtons(0)).toHaveLength(4);
    });
  });

  describe('rating a step', () => {
    it('should show no rating buttons until the step is answered, then the four of them', () => {
      stop = renderStudy(root, study);

      expect(ratingButtons(1)).toHaveLength(0);

      fromStep(1, { type: 'finish', score: null });

      expect(ratingButtons(1).map((each) => each.textContent)).toEqual(['Again', 'Hard', 'Good', 'Easy']);
      expect(chosen(1)).toEqual([]);
      expect(steps()[1]?.querySelector('.ratings')?.getAttribute('aria-label')).toBe('How well did you know “nosotros”?');
      expect(steps()[1]?.querySelector('.rating-hint')?.textContent).toBe('How well did you know it?');
    });

    it.each([
      [1, 'Good'],
      [0.6, 'Hard'],
      [0.2, 'Again'],
    ])('should mark the rating a score of %s suggests, and choose nothing', (score, suggestion) => {
      stop = renderStudy(root, study);

      fromStep(1, { type: 'finish', score });

      const marked = ratingButtons(1).filter((each) => each.classList.contains('suggested'));
      expect(marked.map((each) => each.textContent)).toEqual([suggestion]);
      expect(steps()[1]?.querySelector('.rating-hint')?.textContent).toBe(
        `How well did you know it? The step suggests ${suggestion}.`,
      );
      expect(chosen(1)).toEqual([]);
    });

    it('should mark the rating the user chose, and let them change it', () => {
      stop = renderStudy(root, study);
      fromStep(1, { type: 'finish', score: 1 });

      rate(1, 'easy');
      expect(chosen(1)).toEqual(['Easy']);

      rate(1, 'hard');
      expect(chosen(1)).toEqual(['Hard']);
    });

    it('should send on the ratings of a card once every step that was asked has one, in the order asked', () => {
      const onCardRated = rated('saved');
      stop = renderStudy(root, study, { onCardRated });
      button('next').click();

      fromStep(0, { type: 'finish', score: 1 });
      rate(0, 'good');
      expect(onCardRated).not.toHaveBeenCalled();

      fromStep(1, { type: 'finish', score: null });
      rate(1, 'again');

      expect(onCardRated).toHaveBeenCalledTimes(1);
      expect(onCardRated).toHaveBeenCalledWith({
        cardId: 'card-dog',
        steps: [
          { stepId: 's4', rating: 'GOOD', score: 1 },
          { stepId: 's5', rating: 'AGAIN', score: null },
        ],
      });
    });

    it('should send on only the steps that were asked, not the notes', () => {
      const onCardRated = rated('saved');
      stop = renderStudy(root, study, { onCardRated });

      fromStep(1, { type: 'finish', score: 0 });
      rate(1, 'again');

      expect(onCardRated).toHaveBeenCalledWith({ cardId: 'card-ir', steps: [{ stepId: 's2', rating: 'AGAIN', score: 0 }] });
    });

    it('should only say the card is rated when nobody takes the ratings', () => {
      stop = renderStudy(root, study);
      fromStep(1, { type: 'finish', score: 1 });

      rate(1, 'good');

      expect(status()).toBe('Every step that was due is rated.');
    });
  });

  describe('saving a card', () => {
    it('should lock the ratings and the way to other cards while the ratings are on their way', () => {
      const onCardRated = vi.fn<(ratings: CardRatings) => Promise<CardOutcome>>(() => new Promise(() => undefined));
      stop = renderStudy(root, study, { onCardRated });
      fromStep(1, { type: 'finish', score: 1 });

      rate(1, 'good');
      rate(1, 'easy');

      expect(status()).toBe('Saving your ratings…');
      expect(ratingButtons(1).every((each) => each.disabled)).toBe(true);
      expect([button('start-over').disabled, button('previous').disabled, button('next').disabled]).toEqual([true, true, true]);
      // The second press came while saving: it changed nothing and sent nothing.
      expect(chosen(1)).toEqual(['Good']);
      expect(onCardRated).toHaveBeenCalledTimes(1);
    });

    it('should say the card is saved, keep its ratings as they are, and open the way to the next card', async () => {
      const onCardRated = rated('saved');
      stop = renderStudy(root, study, { onCardRated });
      fromStep(1, { type: 'finish', score: 1 });

      rate(1, 'good');
      await settle();

      expect(status()).toBe('Saved.');
      expect(ratingButtons(1).every((each) => each.disabled)).toBe(true);
      expect(button('start-over').hidden).toBe(true);
      expect(button('next').disabled).toBe(false);
      // The keyboard is on the way to the next card, not on a button that no longer works.
      expect(document.activeElement).toBe(button('next'));

      rate(1, 'easy');
      expect(chosen(1)).toEqual(['Good']);
      expect(onCardRated).toHaveBeenCalledTimes(1);
    });

    it('should say so when the card that was saved is the last one', async () => {
      stop = renderStudy(root, study, { onCardRated: rated('saved') });
      button('next').click();
      fromStep(0, { type: 'finish', score: 1 });
      rate(0, 'good');
      fromStep(1, { type: 'finish', score: 1 });

      rate(1, 'good');
      await settle();

      expect(status()).toBe('Saved. That was the last card here.');
    });

    it('should not ask a saved card again when the user comes back to it', async () => {
      stop = renderStudy(root, study, { onCardRated: rated('saved') });
      fromStep(1, { type: 'finish', score: 1 });
      rate(1, 'good');
      await settle();

      button('next').click();
      button('previous').click();

      expect(frames()).toHaveLength(0);
      expect(root.querySelector('.frame-note')?.textContent).toBe('This card is reviewed and saved.');
      expect(button('start-over').hidden).toBe(true);
      expect(status()).toBe('');
    });

    it('should say the ratings were handed to the assistant when it saves them instead, and let them be changed', async () => {
      const onCardRated = rated('handed-over');
      stop = renderStudy(root, study, { onCardRated });
      fromStep(1, { type: 'finish', score: 1 });

      rate(1, 'good');
      await settle();

      expect(status()).toBe('Every step that was due is rated. Your ratings were handed to the assistant to save.');
      expect(ratingButtons(1).some((each) => each.disabled)).toBe(false);

      rate(1, 'easy');

      expect(onCardRated).toHaveBeenCalledTimes(2);
      expect(onCardRated.mock.calls[1]?.[0].steps).toEqual([{ stepId: 's2', rating: 'EASY', score: 1 }]);
    });

    it('should say why the ratings were not saved, and send them again when the user rates again', async () => {
      const onCardRated = vi
        .fn<(ratings: CardRatings) => Promise<CardOutcome>>()
        .mockRejectedValueOnce(new Error('Step s2 is not due yet'))
        .mockResolvedValueOnce('saved');
      stop = renderStudy(root, study, { onCardRated });
      fromStep(1, { type: 'finish', score: 1 });

      rate(1, 'good');
      await settle();

      expect(status()).toBe('Your ratings were not saved (Step s2 is not due yet). Choose a rating to try again.');
      expect(root.querySelector('.status')?.classList.contains('status-error')).toBe(true);
      expect(ratingButtons(1).some((each) => each.disabled)).toBe(false);
      expect(button('start-over').disabled).toBe(false);

      rate(1, 'good');
      await settle();

      expect(onCardRated).toHaveBeenCalledTimes(2);
      expect(status()).toBe('Saved.');
      expect(root.querySelector('.status')?.classList.contains('status-error')).toBe(false);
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

    it('should start the card again from its first step, with no rating kept', () => {
      const onCardRated = rated('saved');
      stop = renderStudy(root, study, { onCardRated });
      button('next').click();
      fromStep(0, { type: 'finish', score: 1 });
      rate(0, 'good');

      button('start-over').click();

      expect(names()).toEqual(['Step 1 of 2 · el perro']);
      expect(ratingButtons(0)).toHaveLength(0);
      expect(status()).toBe('Answer the step above.');

      // The rating from before the restart does not count towards the card.
      fromStep(0, { type: 'finish', score: 1 });
      rate(0, 'good');
      fromStep(1, { type: 'finish', score: 1 });
      expect(onCardRated).not.toHaveBeenCalled();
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
