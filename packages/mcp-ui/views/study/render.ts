import type { CardsPreviewSource, StudyCard, StudyData, StudyStep } from '../../src/contract';
import { STUDY_SHOWS } from '../../src/contract';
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

function captionText({ deck, cards, total }: StudyData, index: number): string {
  const place = `Card ${index + 1} of ${cards.length} · “${deck.name}”`;
  return total > cards.length ? `${place} · ${total} due in all` : place;
}

function answeredText({ score }: FinishMessage): string {
  return score === null ? 'Answered.' : `Answered. The step reported ${Math.round(score * 100)}% right.`;
}

const WAITING = 'Answer the step above.';
const doneText = (asked: number): string =>
  asked === 1 ? 'The step that was due is answered.' : 'Every step that was due is answered.';

/**
 * Plays a deck's due cards in root, replacing whatever was there: one card at
 * a time, with Previous and Next. On a card the steps come in their order. A
 * step that is due is asked, and the steps after it wait until it is
 * answered. A step that is not due is a note: it is shown with its answer
 * and nothing to do. So a note that comes before the step being asked shows
 * with it, and a note that comes after it shows only once it is answered: a
 * later step can give an earlier answer away.
 *
 * Each step is drawn by its step type's code in a frame of its own.
 *
 * Returns a function that stops the cards.
 */
export function renderStudy(root: HTMLElement, study: StudyData): () => void {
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

  const stopCard = (): void => {
    for (const stopStep of stops) stopStep();
    stops = [];
  };

  /** Draws step `at` of the card under the steps before it. onAnswered is called once, for a step that is asked. */
  const showStep = (card: StudyCard, at: number, onAnswered?: () => void): void => {
    const step = card.steps[at] as StudyStep;
    const source = sources[step.source] as CardsPreviewSource;
    const isNote = step.show === 'note';
    const asked = card.steps.filter((other) => other.show === 'ask');
    const place = `Step ${asked.indexOf(step) + 1} of ${asked.length}`;
    const title = isNote ? `Note · ${step.label}` : asked.length > 1 ? `${place} · ${step.label}` : step.label;

    const box = el('div', 'frame-box');
    const stepStatus = el('p', 'step-status');
    cardBox.append(el('section', isNote ? 'step note' : 'step', el('h2', 'step-name', title), box, stepStatus));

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

  /** Shows the card's steps from `at` on: notes at once, up to and including the next step to ask. */
  const play = (card: StudyCard, at: number): void => {
    for (let place = at; place < card.steps.length; place += 1) {
      if ((card.steps[place] as StudyStep).show === 'ask') {
        status.textContent = WAITING;
        showStep(card, place, () => play(card, place + 1));
        return;
      }
      showStep(card, place);
    }
    status.textContent = doneText(card.steps.filter((step) => step.show === 'ask').length);
  };

  const showCard = (): void => {
    stopCard();
    caption.textContent = captionText(study, index);
    previous.disabled = index === 0;
    next.disabled = index === cards.length - 1;
    cardBox.replaceChildren();
    play(cards[index] as StudyCard, 0);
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
