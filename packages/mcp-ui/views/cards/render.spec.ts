import type { CardsViewData } from '../../src/contract';
import { errorText, renderCards, renderMessage, toCardsViewData } from './render';

const deck = { id: '01a25bfd-847a-7652-a645-18165e978143', name: 'Spanish' };

function flashcard(id: string, front: string, back: string) {
  return { id, steps: [{ label: 'Flashcard', front, back }] };
}

describe('toCardsViewData', () => {
  it('should accept a list_cards result', () => {
    const data: CardsViewData = { deck, cards: [flashcard('c1', 'el perro', 'the dog')], total: 1 };
    expect(toCardsViewData(data)).toEqual(data);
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
      total: 2,
    });

    expect(root.querySelector('h1')?.textContent).toBe('Spanish');
    expect(root.querySelector('.count')?.textContent).toBe('2 cards');
    const fronts = [...root.querySelectorAll('.face-front .face-text')].map((el) => el.textContent);
    expect(fronts).toEqual(['el perro', 'el gato']);
  });

  it('should flip a card to its back on click, and back again', () => {
    renderCards(root, { deck, cards: [flashcard('c1', 'el perro', 'the dog')], total: 1 });
    const card = root.querySelector<HTMLButtonElement>('button.card');

    expect(card?.getAttribute('aria-pressed')).toBe('false');
    card?.click();
    expect(card?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.face-back .face-text')?.textContent).toBe('the dog');
    card?.click();
    expect(card?.getAttribute('aria-pressed')).toBe('false');
  });

  it('should show card text as text, never as markup', () => {
    renderCards(root, { deck, cards: [flashcard('c1', '<img src=x onerror=alert(1)>', 'b')], total: 1 });

    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.face-front .face-text')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('should show a card with no flashcard step by its label, without flipping', () => {
    renderCards(root, {
      deck,
      cards: [{ id: 'c1', steps: [{ label: 'Conjugate', front: null, back: null }] }],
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
      total: 1,
    });

    expect(root.querySelector('.more-steps')?.textContent).toBe('+1 more step');
  });

  it('should say so when the deck has no cards', () => {
    renderCards(root, { deck, cards: [], total: 0 });

    expect(root.querySelector('.count')?.textContent).toBe('0 cards');
    expect(root.querySelector('.empty')?.textContent).toContain('No cards');
  });

  it('should say when it shows only the newest cards of a bigger deck', () => {
    renderCards(root, { deck, cards: [flashcard('c1', 'el perro', 'the dog')], total: 120 });

    expect(root.querySelector('.count')?.textContent).toBe('Newest 1 of 120 cards');
  });

  it('should call onRefresh from the refresh button', () => {
    const onRefresh = vi.fn();
    renderCards(root, { deck, cards: [], total: 0 }, { onRefresh });

    root.querySelector<HTMLButtonElement>('button.refresh')?.click();
    expect(onRefresh).toHaveBeenCalledTimes(1);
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
    renderCards(root, { deck, cards: [], total: 0 });
    renderMessage(root, 'These cards could not be shown.');

    expect(root.children).toHaveLength(1);
    expect(root.textContent).toBe('These cards could not be shown.');
  });
});
