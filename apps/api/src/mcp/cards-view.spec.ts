import { cardsViewOutput, toCardsViewData, type CardsViewSource } from './cards-view';

const deck = { id: '01a25bfd-847a-7652-a645-18165e978143', name: 'Spanish' };

type SourceCard = CardsViewSource['cards'][number];

function card(id: string, label: string, data: unknown): SourceCard {
  return { id, steps: [{ label, data }] } as unknown as SourceCard;
}

function page(cards: SourceCard[], rest: Partial<CardsViewSource> = {}): CardsViewSource {
  return { deck, cards, nextCursor: null, total: cards.length, ...rest };
}

describe('toCardsViewData', () => {
  it('should give each flashcard step its front and back', () => {
    const view = toCardsViewData(
      page([card('c1', 'Flashcard', { front: 'el perro', back: 'the dog' })]),
    );

    expect(view).toEqual({
      deck,
      cards: [{ id: 'c1', steps: [{ label: 'Flashcard', front: 'el perro', back: 'the dog' }] }],
      nextCursor: null,
      total: 1,
    });
    expect(cardsViewOutput.safeParse(view).success).toBe(true);
  });

  it.each([
    ['another step type', { prompt: 'conjugate hablar' }],
    ['a front with no back', { front: 'hablar' }],
    ['a non-text front', { front: 1, back: 'one' }],
    ['no data', null],
  ])('should leave front and back null for %s', (_name, data) => {
    const view = toCardsViewData(page([card('c1', 'Other', data)]));

    expect(view.cards[0]?.steps).toEqual([{ label: 'Other', front: null, back: null }]);
  });

  it('should keep only what the view needs from the deck', () => {
    const view = toCardsViewData(
      page([], { deck: { ...deck, description: 'secret notes', userId: 'u1' } as typeof deck }),
    );

    expect(view).toEqual({ deck, cards: [], nextCursor: null, total: 0 });
  });

  it('should pass on the cursor for the next page and the count of the whole deck', () => {
    const cards = ['c1', 'c2'].map((id) => card(id, 'Flashcard', { front: 'a', back: 'b' }));
    const view = toCardsViewData(page(cards, { nextCursor: 'c2', total: 3 }));

    expect(view.cards.map((item) => item.id)).toEqual(['c1', 'c2']);
    expect(view.nextCursor).toBe('c2');
    expect(view.total).toBe(3);
    expect(cardsViewOutput.safeParse(view).success).toBe(true);
  });
});
