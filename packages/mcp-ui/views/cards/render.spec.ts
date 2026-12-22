import type { CardsViewData } from '../../src/contract';
import { addPage, errorText, renderCards, renderMessage, toCardsViewData } from './render';

const deck = { id: '01a25bfd-847a-7652-a645-18165e978143', name: 'Spanish' };
const CURSOR = '01a25bfd-9f3c-7b1e-8d2a-5c6f7a8b9c0d';

function flashcard(id: string, front: string, back: string) {
  return { id, steps: [{ label: 'Flashcard', front, back }] };
}

describe('toCardsViewData', () => {
  it('should accept a list_cards result', () => {
    const data: CardsViewData = {
      deck,
      cards: [flashcard('c1', 'el perro', 'the dog')],
      nextCursor: CURSOR,
      total: 1,
    };
    expect(toCardsViewData(data)).toEqual(data);
  });

  it('should read a result with no cursor as the last page', () => {
    expect(toCardsViewData({ deck, cards: [], total: 0 })?.nextCursor).toBeNull();
    expect(toCardsViewData({ deck, cards: [], nextCursor: null, total: 0 })?.nextCursor).toBeNull();
  });

  it.each([
    undefined,
    null,
    'cards',
    { deck },
    { deck, cards: [] },
    { deck: { id: 1, name: 'x' }, cards: [], total: 0 },
    { deck: { id: 'not-a-uuid', name: 'x' }, cards: [], total: 0 },
    { deck, cards: [{ id: 'c1', steps: [{ label: 'x', front: 1, back: null }] }], total: 1 },
    { deck, cards: [], nextCursor: 'not-a-uuid', total: 0 },
    { deck, cards: [], nextCursor: 7, total: 0 },
  ])('should refuse %j', (value) => {
    expect(toCardsViewData(value)).toBeNull();
  });
});

describe('renderCards', () => {
  let root: HTMLElement;

  beforeEach(() => {
    root = document.createElement('main');
  });

  it('should show the deck name, the count and each front', () => {
    renderCards(root, {
      deck,
      cards: [flashcard('c1', 'el perro', 'the dog'), flashcard('c2', 'el gato', 'the cat')],
      nextCursor: null,
      total: 2,
    });

    expect(root.querySelector('h1')?.textContent).toBe('Spanish');
    expect(root.querySelector('.count')?.textContent).toBe('2 cards');
    const fronts = [...root.querySelectorAll('.face-front .face-text')].map((el) => el.textContent);
    expect(fronts).toEqual(['el perro', 'el gato']);
  });

  it('should flip a card to its back on click, and back again', () => {
    renderCards(root, { deck, cards: [flashcard('c1', 'el perro', 'the dog')], nextCursor: null, total: 1 });
    const card = root.querySelector<HTMLButtonElement>('button.card');

    expect(card?.getAttribute('aria-pressed')).toBe('false');
    card?.click();
    expect(card?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.face-back .face-text')?.textContent).toBe('the dog');
    card?.click();
    expect(card?.getAttribute('aria-pressed')).toBe('false');
  });

  it('should show card text as text, never as markup', () => {
    renderCards(root, { deck, cards: [flashcard('c1', '<img src=x onerror=alert(1)>', 'b')], nextCursor: null, total: 1 });

    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.face-front .face-text')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('should show a card with no flashcard step by its label, without flipping', () => {
    renderCards(root, {
      deck,
      cards: [{ id: 'c1', steps: [{ label: 'Conjugate', front: null, back: null }] }],
      nextCursor: null,
      total: 1,
    });

    expect(root.querySelector('button.card')).toBeNull();
    expect(root.querySelector('.card-static')?.textContent).toContain('Conjugate');
  });

  it('should say how many more steps a card has', () => {
    renderCards(root, {
      deck,
      cards: [
        {
          id: 'c1',
          steps: [
            { label: 'Flashcard', front: 'hablar', back: 'to speak' },
            { label: 'Conjugate', front: null, back: null },
          ],
        },
      ],
      nextCursor: null,
      total: 1,
    });

    expect(root.querySelector('.more-steps')?.textContent).toBe('+1 more step');
  });

  it('should say so when the deck has no cards', () => {
    renderCards(root, { deck, cards: [], nextCursor: null, total: 0 });

    expect(root.querySelector('.count')?.textContent).toBe('0 cards');
    expect(root.querySelector('.empty')?.textContent).toContain('No cards');
  });

  it('should say when it shows only the newest cards of a bigger deck', () => {
    renderCards(root, {
      deck,
      cards: [flashcard('c1', 'el perro', 'the dog')],
      nextCursor: CURSOR,
      total: 120,
    });

    expect(root.querySelector('.count')?.textContent).toBe('Newest 1 of 120 cards');
  });

  it('should offer more cards when there is a next page, and call onShowMore', () => {
    const onShowMore = vi.fn();
    renderCards(
      root,
      { deck, cards: [flashcard('c1', 'el perro', 'the dog')], nextCursor: CURSOR, total: 3 },
      { onShowMore },
    );

    const more = root.querySelector<HTMLButtonElement>('button.more');
    expect(more?.textContent).toBe('Show more');
    more?.click();
    expect(onShowMore).toHaveBeenCalledTimes(1);
  });

  it('should take one click on Show more, not two, while the cards load', () => {
    const onShowMore = vi.fn();
    renderCards(
      root,
      { deck, cards: [flashcard('c1', 'el perro', 'the dog')], nextCursor: CURSOR, total: 3 },
      { onShowMore },
    );

    const more = root.querySelector<HTMLButtonElement>('button.more');
    more?.click();
    more?.click();

    expect(more?.disabled).toBe(true);
    expect(onShowMore).toHaveBeenCalledTimes(1);
  });

  it('should not offer more cards on the last page, or with nothing to call', () => {
    const lastPage = { deck, cards: [flashcard('c1', 'el perro', 'the dog')], nextCursor: null, total: 1 };
    renderCards(root, lastPage, { onShowMore: vi.fn() });
    expect(root.querySelector('button.more')).toBeNull();

    renderCards(root, { ...lastPage, nextCursor: CURSOR, total: 3 });
    expect(root.querySelector('button.more')).toBeNull();
  });

  it('should show a notice under the cards, keeping them on screen', () => {
    renderCards(
      root,
      { deck, cards: [flashcard('c1', 'el perro', 'the dog')], nextCursor: CURSOR, total: 3 },
      { notice: 'Could not load more cards. Try again.' },
    );

    expect(root.querySelector('.notice')?.textContent).toBe('Could not load more cards. Try again.');
    expect(root.querySelectorAll('.tile')).toHaveLength(1);
  });

  it('should call onRefresh from the refresh button', () => {
    const onRefresh = vi.fn();
    renderCards(root, { deck, cards: [], nextCursor: null, total: 0 }, { onRefresh });

    root.querySelector<HTMLButtonElement>('button.refresh')?.click();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});

describe('addPage', () => {
  it('should put the next page after the cards already shown, and take its cursor and total', () => {
    const shown: CardsViewData = {
      deck,
      cards: [flashcard('c1', 'el perro', 'the dog')],
      nextCursor: CURSOR,
      total: 2,
    };
    const next: CardsViewData = {
      deck,
      cards: [flashcard('c2', 'el gato', 'the cat')],
      nextCursor: null,
      total: 3,
    };

    expect(addPage(shown, next)).toEqual({
      deck,
      cards: [flashcard('c1', 'el perro', 'the dog'), flashcard('c2', 'el gato', 'the cat')],
      nextCursor: null,
      total: 3,
    });
    // The page that was shown is left as it was.
    expect(shown.cards).toHaveLength(1);
  });

  it('should not show a card twice when a page repeats one', () => {
    const shown: CardsViewData = { deck, cards: [flashcard('c1', 'a', 'b')], nextCursor: CURSOR, total: 2 };
    const next: CardsViewData = {
      deck,
      cards: [flashcard('c1', 'a', 'b'), flashcard('c2', 'c', 'd')],
      nextCursor: null,
      total: 2,
    };

    expect(addPage(shown, next).cards.map((card) => card.id)).toEqual(['c1', 'c2']);
  });
});

describe('errorText', () => {
  it("should give the result's first text block", () => {
    expect(errorText({ content: [{ type: 'text', text: 'Deck not found' }] })).toBe('Deck not found');
  });

  it('should fall back to a general message', () => {
    expect(errorText({})).toBe('These cards could not be shown.');
    expect(errorText({ content: [{ type: 'image' }] })).toBe('These cards could not be shown.');
  });
});

describe('renderMessage', () => {
  it('should replace the view with one message', () => {
    const root = document.createElement('main');
    renderCards(root, { deck, cards: [], nextCursor: null, total: 0 });
    renderMessage(root, 'These cards could not be shown.');

    expect(root.children).toHaveLength(1);
    expect(root.textContent).toBe('These cards could not be shown.');
  });
});
