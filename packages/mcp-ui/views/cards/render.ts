import type { CardsViewCard, CardsViewData, CardsViewStep } from '../../src/contract';

export interface RenderOptions {
  onRefresh?: () => void;
  /** Called by the Show more button, which appears only when there is a next page. */
  onShowMore?: () => void;
  /** One line under the cards, such as why more could not be loaded. */
  notice?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERAL_ERROR = 'These cards could not be shown.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isStep(value: unknown): value is CardsViewStep {
  return (
    isRecord(value) &&
    typeof value.label === 'string' &&
    isTextOrNull(value.front) &&
    isTextOrNull(value.back)
  );
}

function isCard(value: unknown): value is CardsViewCard {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    Array.isArray(value.steps) &&
    value.steps.every(isStep)
  );
}

/**
 * The tool result's structuredContent, if it has the shape list_cards
 * promises. Anything else gives null, and the view shows a message instead.
 */
export function toCardsViewData(value: unknown): CardsViewData | null {
  if (!isRecord(value) || !isRecord(value.deck) || !Array.isArray(value.cards)) {
    return null;
  }
  const { id, name } = value.deck;
  const { total } = value;
  // A result without a cursor is a last page.
  const nextCursor = value.nextCursor ?? null;
  if (
    typeof id !== 'string' ||
    !UUID.test(id) ||
    typeof name !== 'string' ||
    typeof total !== 'number' ||
    !(nextCursor === null || (typeof nextCursor === 'string' && UUID.test(nextCursor))) ||
    !value.cards.every(isCard)
  ) {
    return null;
  }
  return { deck: { id, name }, cards: value.cards, nextCursor, total };
}

/**
 * The cards on screen with the next page added after them. The cursor and
 * the total come from the newer page. Returns a new object.
 */
export function addPage(shown: CardsViewData, next: CardsViewData): CardsViewData {
  const shownIds = new Set(shown.cards.map((card) => card.id));
  return {
    ...next,
    cards: [...shown.cards, ...next.cards.filter((card) => !shownIds.has(card.id))],
  };
}

/** The text an error result carries (what the model was told), or a general message. */
export function errorText(result: { content?: unknown }): string {
  const [first] = Array.isArray(result.content) ? result.content : [];
  return isRecord(first) && first.type === 'text' && typeof first.text === 'string' && first.text
    ? first.text
    : GENERAL_ERROR;
}

/** Makes an element. Text always goes in as text, never as markup. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function countText({ cards, total }: CardsViewData): string {
  return cards.length < total ? `Newest ${cards.length} of ${plural(total, 'card')}` : plural(total, 'card');
}

function face(side: 'front' | 'back', text: string): HTMLElement {
  return el(
    'span',
    `face face-${side}`,
    el('span', 'face-label', side === 'front' ? 'Front' : 'Back'),
    el('span', 'face-text', text),
  );
}

function moreSteps(card: CardsViewCard): HTMLElement[] {
  const more = card.steps.length - 1;
  return more > 0 ? [el('span', 'more-steps', `+${plural(more, 'more step')}`)] : [];
}

function cardTile(card: CardsViewCard): HTMLElement {
  const step = card.steps.find((s) => s.front !== null && s.back !== null);
  if (!step || step.front === null || step.back === null) {
    const label = card.steps[0]?.label ?? 'Empty card';
    return el(
      'li',
      'tile',
      el('div', 'card card-static', el('span', 'face-label', 'Step'), el('span', 'face-text', label)),
      ...moreSteps(card),
    );
  }

  const button = el(
    'button',
    'card',
    el('span', 'card-inner', face('front', step.front), face('back', step.back)),
  );
  button.type = 'button';
  button.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-label', 'Flip card');
  button.addEventListener('click', () => {
    const flipped = button.getAttribute('aria-pressed') === 'true';
    button.setAttribute('aria-pressed', String(!flipped));
  });
  return el('li', 'tile', button, ...moreSteps(card));
}

function header(data: CardsViewData, options: RenderOptions): HTMLElement {
  const title = el('div', 'title', el('h1', '', data.deck.name), el('p', 'count', countText(data)));
  const head = el('header', 'head', title);
  if (options.onRefresh) {
    const refresh = el('button', 'refresh', 'Refresh');
    refresh.type = 'button';
    refresh.addEventListener('click', () => options.onRefresh?.());
    head.append(refresh);
  }
  return head;
}

function footer(data: CardsViewData, options: RenderOptions): HTMLElement[] {
  const parts: HTMLElement[] = [];
  if (options.notice) {
    const notice = el('p', 'notice', options.notice);
    notice.setAttribute('role', 'status');
    parts.push(notice);
  }
  if (data.nextCursor && options.onShowMore) {
    const more = el('button', 'more', 'Show more');
    more.type = 'button';
    more.addEventListener('click', () => {
      // One request at a time: the next draw brings a fresh button.
      more.disabled = true;
      options.onShowMore?.();
    });
    parts.push(more);
  }
  return parts.length > 0 ? [el('footer', 'foot', ...parts)] : [];
}

/** Draws a deck's cards into root, replacing whatever was there. */
export function renderCards(root: HTMLElement, data: CardsViewData, options: RenderOptions = {}): void {
  const body =
    data.cards.length > 0
      ? el('ul', 'cards', ...data.cards.map(cardTile))
      : el('p', 'empty', 'No cards in this deck yet.');
  root.replaceChildren(header(data, options), body, ...footer(data, options));
}

/** Replaces the view with one line of text: loading, or something went wrong. */
export function renderMessage(root: HTMLElement, text: string): void {
  root.replaceChildren(el('p', 'message', text));
}
