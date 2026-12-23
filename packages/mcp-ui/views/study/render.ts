import type { CardsPreviewSource, StudyCard, StudyData, StudyRating, StudyStep } from '../../src/contract';
import { STUDY_RATINGS, STUDY_SHOWS } from '../../src/contract';
import type { FinishMessage } from '../../src/step-frame/messages';
import { toSource } from '../cards-preview/render';
import { el, isRecord } from '../shared/dom';
import { NOT_STARTED, START_WAIT_MS, drawStep } from '../shared/step-frame';

const isText = (value: unknown): value is string => typeof value === 'string';
const isWholeNumber = (value: unknown): value is number => Number.isInteger(value);
const isObject = (value: unknown): value is Record<string, unknown> => isRecord(value) && !Array.isArray(value);
const isShow = (value: unknown): value is StudyStep['show'] => STUDY_SHOWS.some((show) => show === value);

function toStep(value: unknown, sources: Map<string, CardsPreviewSource>): StudyStep | null {
  if (!isObject(value) || !isText(value.id) || !isText(value.label) || !isText(value.source)) return null;
  if (!isObject(value.data) || !isShow(value.show)) return null;
  // A step must be drawn by code that was sent with it.
  if (!sources.has(value.source)) return null;
  return { id: value.id, label: value.label, source: value.source, data: value.data, show: value.show };
}

function toCard(value: unknown, sources: Map<string, CardsPreviewSource>): StudyCard | null {
  if (!isObject(value) || !isText(value.id) || !isWholeNumber(value.seed)) return null;
  if (!Array.isArray(value.steps) || value.steps.length === 0) return null;
  const steps = value.steps.map((step) => toStep(step, sources));
  if (!steps.every((step) => step !== null)) return null;
  // A due card has a step to ask: one that is all notes is not a card to study.
  return steps.some((step) => step.show === 'ask') ? { id: value.id, seed: value.seed, steps } : null;
}

/**
 * The tool result's structuredContent, if it has the shape study_cards
 * promises. Anything else gives null, and the view shows a message instead.
 * A deck with nothing due is a result too: its cards are an empty list.
 * Returns a new object holding only what the view reads.
 */
export function toStudyData(value: unknown): StudyData | null {
  if (!isObject(value) || !isObject(value.sources) || !Array.isArray(value.cards)) return null;
  const { deck, total } = value;
  if (!isObject(deck) || !isText(deck.id) || !isText(deck.name)) return null;
  if (!isWholeNumber(total) || total < value.cards.length) return null;

  // A Map, so a step cannot name something every object has, such as toString.
  const sources = new Map<string, CardsPreviewSource>();
  for (const [key, source] of Object.entries(value.sources)) {
    const read = toSource(source);
    // Studying runs saved versions only: nobody agreed to run anything else.
    if (!read || read.saved === null) return null;
    sources.set(key, read);
  }

  const cards = value.cards.map((card) => toCard(card, sources));
  if (!cards.every((card) => card !== null)) return null;
  return { deck: { id: deck.id, name: deck.name }, cards, total, sources: Object.fromEntries(sources) };
}

/** How the user rated the steps of one card that were asked, in the order they were asked. */
export interface CardRatings {
  cardId: string;
  steps: { stepId: string; rating: StudyRating; score: number | null }[];
}

/** What became of a card's ratings: saved from here, or handed to the model to save. */
export type CardOutcome = 'saved' | 'handed-over';

export interface StudyOptions {
  /**
   * Called when every step of a card that was asked has a rating, and again
   * if the user rates again after that failed or after the ratings were only
   * handed over. It says what became of the ratings; a rejection says they
   * were not saved, and its message is shown to the user.
   */
  onCardRated?: (ratings: CardRatings) => Promise<CardOutcome>;
}

const RATING_NAMES: Record<StudyRating, string> = { AGAIN: 'Again', HARD: 'Hard', GOOD: 'Good', EASY: 'Easy' };

/**
 * The rating a step's score points at, or null when the step gave none. Only
 * a suggestion: the user picks. It never suggests Easy, because a score says
 * the answer was right, not that it took no effort.
 */
export function suggestedRating(score: number | null): StudyRating | null {
  if (score === null) return null;
  if (score < 0.5) return 'AGAIN';
  return score < 0.9 ? 'HARD' : 'GOOD';
}

function captionText({ deck, cards, total }: StudyData, index: number): string {
  const place = `Card ${index + 1} of ${cards.length} · “${deck.name}”`;
  return total > cards.length ? `${place} · ${total} due in all` : place;
}

function answeredText({ score }: FinishMessage): string {
  return score === null ? 'Answered.' : `Answered. The step reported ${Math.round(score * 100)}% right.`;
}

const WAITING = 'Answer the step above.';
const RATE = 'Rate the step above: how well did you know it?';
const RATED = 'Every step that was due is rated.';
const SAVING = 'Saving your ratings…';
const SAVED = 'Saved.';
const SAVED_LAST = 'Saved. That was the last card here.';
const SAVED_ALREADY = 'This card is reviewed and saved.';
const HANDED_OVER = `${RATED} Your ratings were handed to the assistant to save.`;
const notSavedText = (reason: string): string => `Your ratings were not saved (${reason}). Choose a rating to try again.`;

/**
 * Plays a deck's due cards in root, replacing whatever was there: one card at
 * a time, with Previous and Next. On a card the steps come in their order. A
 * step that is due is asked; once it is answered the user rates it, and the
 * next step to ask waits for that rating. A step that is not due is a note:
 * it is shown with its answer and nothing to do. So a note that comes before
 * the step being asked shows with it, and a note that comes after it shows
 * only once it is answered: a later step can give an earlier answer away.
 *
 * Each step is drawn by its step type's code in a frame of its own. The
 * rating buttons are the view's, not the step's: a step's code can suggest a
 * rating through its score and cannot give one.
 *
 * When every step of a card that was asked is rated, the ratings are saved
 * at once, and a saved card is not asked again.
 *
 * Returns a function that stops the cards.
 */
export function renderStudy(root: HTMLElement, study: StudyData, options: StudyOptions = {}): () => void {
  const { cards, sources } = study;
  if (cards.length === 0) {
    root.replaceChildren(
      el('header', 'head', el('div', 'title', el('h1', '', 'Study'))),
      el('p', 'message', `Nothing is due in “${study.deck.name}”.`),
    );
    return () => undefined;
  }

  const caption = el('p', 'caption');
  const startOver = el('button', 'pill start-over', 'Start over');
  const previous = el('button', 'pill previous', 'Previous');
  const next = el('button', 'pill next', 'Next');
  for (const button of [startOver, previous, next]) button.type = 'button';
  previous.hidden = next.hidden = cards.length === 1;

  const cardBox = el('div', 'card-steps');
  const status = el('p', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  let index = 0;
  // What stops the steps of the card on screen: their listeners and timers.
  let stops: (() => void)[] = [];
  // The ratings given on the card on screen, by step id. Starting a card again clears them.
  let ratings = new Map<string, { rating: StudyRating; score: number | null }>();
  // The cards whose reviews are saved. A saved card's steps are no longer due.
  const saved = new Set<string>();
  // True while a card's ratings are on their way: nothing may change under them.
  let isSaving = false;

  const stopCard = (): void => {
    for (const stopStep of stops) stopStep();
    stops = [];
  };

  const say = (text: string, isError = false): void => {
    status.textContent = text;
    status.classList.toggle('status-error', isError);
    // A failure interrupts a screen reader; anything else waits its turn.
    status.setAttribute('aria-live', isError ? 'assertive' : 'polite');
  };

  const askedOf = (card: StudyCard): StudyStep[] => card.steps.filter((step) => step.show === 'ask');

  /** The rating buttons on screen can be pressed, or not. */
  const lockRatings = (isLocked: boolean): void => {
    for (const button of cardBox.querySelectorAll<HTMLButtonElement>('button.rating')) button.disabled = isLocked;
  };

  /** Sends the card's ratings on once every step that was asked has one, and says how that went. */
  const report = (card: StudyCard): void => {
    const asked = askedOf(card);
    if (!asked.every((step) => ratings.has(step.id))) return;
    if (!options.onCardRated) {
      say(RATED);
      return;
    }

    isSaving = true;
    lockRatings(true);
    startOver.disabled = previous.disabled = next.disabled = true;
    say(SAVING);
    const finish = (text: string, isError = false): void => {
      isSaving = false;
      startOver.disabled = false;
      previous.disabled = index === 0;
      next.disabled = index === cards.length - 1;
      say(text, isError);
    };
    options
      .onCardRated({
        cardId: card.id,
        steps: asked.map((step) => ({ stepId: step.id, ...(ratings.get(step.id) as { rating: StudyRating; score: number | null }) })),
      })
      .then(
        (outcome) => {
          if (outcome === 'saved') {
            // The steps are no longer due, so the ratings stay as they are.
            saved.add(card.id);
            startOver.hidden = true;
            finish(index === cards.length - 1 ? SAVED_LAST : SAVED);
            // The rating that was pressed is disabled now, so the keyboard moves on.
            if (!next.disabled && !next.hidden) next.focus();
            return;
          }
          lockRatings(false);
          finish(HANDED_OVER);
        },
        (error: unknown) => {
          lockRatings(false);
          finish(notSavedText(error instanceof Error ? error.message : 'something went wrong'), true);
        },
      );
  };

  /** The four rating buttons for a step that was just answered. onFirstRating is called once. */
  const buildRatings = (card: StudyCard, step: StudyStep, score: number | null, onFirstRating: () => void): HTMLElement => {
    const suggested = suggestedRating(score);
    const buttons = STUDY_RATINGS.map((rating) => {
      const button = el('button', `pill rating rating-${rating.toLowerCase()}`, RATING_NAMES[rating]);
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      if (rating === suggested) button.classList.add('suggested');
      button.addEventListener('click', () => {
        if (isSaving || saved.has(card.id)) return;
        const isFirst = !ratings.has(step.id);
        ratings.set(step.id, { rating, score });
        for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
        if (isFirst) onFirstRating();
        report(card);
      });
      return button;
    });
    const group = el('div', 'ratings', ...buttons);
    group.setAttribute('role', 'group');
    // Named after its step: a card can show several of these groups.
    group.setAttribute('aria-label', `How well did you know “${step.label}”?`);
    const hint = el(
      'p',
      'rating-hint',
      suggested ? `How well did you know it? The step suggests ${RATING_NAMES[suggested]}.` : 'How well did you know it?',
    );
    return el('div', 'rate', hint, group);
  };

  /**
   * Draws step `at` of the card under the steps before it. For a step that is
   * asked: onAnswered is called once it is answered, and onRated once it has
   * its first rating.
   */
  const showStep = (card: StudyCard, at: number, onAnswered?: () => void, onRated?: () => void): void => {
    const step = card.steps[at] as StudyStep;
    const source = sources[step.source] as CardsPreviewSource;
    const isNote = step.show === 'note';
    const asked = askedOf(card);
    const place = `Step ${asked.indexOf(step) + 1} of ${asked.length}`;
    const title = isNote ? `Note · ${step.label}` : asked.length > 1 ? `${place} · ${step.label}` : step.label;

    const box = el('div', 'frame-box');
    const stepStatus = el('p', 'step-status');
    const section = el('section', isNote ? 'step note' : 'step', el('h2', 'step-name', title), box, stepStatus);
    cardBox.append(section);

    const sayOfStep = (text: string, isError = false): void => {
      stepStatus.textContent = text;
      stepStatus.classList.toggle('status-error', isError);
    };

    let isAnswered = false;
    let startTimer = 0;
    const stopStep = drawStep(
      box,
      {
        code: source.code,
        data: step.data,
        seed: card.seed,
        // A note is the step with its answer and nothing to do.
        mode: isNote ? 'context' : 'review',
        title,
      },
      {
        onAlive: () => {
          window.clearTimeout(startTimer);
          // A frame that was slow to start did start after all.
          if (stepStatus.textContent === NOT_STARTED) sayOfStep('');
        },
        onFinish: (message) => {
          // A note has nothing to answer, and a step is answered once.
          if (isNote || isAnswered) return;
          isAnswered = true;
          sayOfStep(answeredText(message));
          section.append(buildRatings(card, step, message.score, () => onRated?.()));
          onAnswered?.();
        },
        onError: (message) => sayOfStep(`This step's code failed: ${message}`, true),
      },
    );
    startTimer = window.setTimeout(() => sayOfStep(NOT_STARTED, true), START_WAIT_MS);
    stops.push(() => {
      window.clearTimeout(startTimer);
      stopStep();
    });
  };

  /** Shows the notes from `from` up to the next step to ask, and returns that step's place. */
  const showNotes = (card: StudyCard, from: number): number => {
    let place = from;
    while (place < card.steps.length && (card.steps[place] as StudyStep).show === 'note') {
      showStep(card, place);
      place += 1;
    }
    return place;
  };

  /** Asks the step at `place`. Past the last step there is nothing left to ask. */
  const ask = (card: StudyCard, place: number): void => {
    if (place >= card.steps.length) return;
    say(WAITING);
    let nextToAsk = card.steps.length;
    showStep(
      card,
      place,
      () => {
        // The answer is out, so the notes after this step can show.
        nextToAsk = showNotes(card, place + 1);
        say(RATE);
      },
      () => ask(card, nextToAsk),
    );
  };

  const showCard = (): void => {
    stopCard();
    ratings = new Map();
    const card = cards[index] as StudyCard;
    caption.textContent = captionText(study, index);
    previous.disabled = index === 0;
    next.disabled = index === cards.length - 1;
    if (saved.has(card.id)) {
      // Its steps are not due any more: asking them again could not be saved.
      startOver.hidden = true;
      cardBox.replaceChildren(el('p', 'frame-note', SAVED_ALREADY));
      say('');
      return;
    }
    startOver.hidden = false;
    cardBox.replaceChildren();
    ask(card, showNotes(card, 0));
  };

  const go = (by: number): void => {
    index = Math.min(cards.length - 1, Math.max(0, index + by));
    showCard();
  };
  startOver.addEventListener('click', showCard);
  previous.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));

  const pager = el('nav', 'pager', startOver, previous, next);
  pager.setAttribute('aria-label', 'Cards');
  root.replaceChildren(
    el('header', 'head', el('div', 'title', el('h1', '', 'Study'), caption), pager),
    cardBox,
    status,
  );
  showCard();

  return stopCard;
}
