import { cardsViewOutput, toCardsViewData } from './cards-view';

const deck = { id: '01a25bfd-847a-7652-a645-18165e978143', name: 'Spanish' };

function step(label: string, data: unknown) {
  return { label, data } as Parameters<typeof toCardsViewData>[1][number]['steps'][number];
}

describe('toCardsViewData', () => {
  it('should give each flashcard step its front and back', () => {
    const view = toCardsViewData(deck, [
      { id: 'c1', steps: [step('Flashcard', { front: 'el perro', back: 'the dog' })] },
    ] as Parameters<typeof toCardsViewData>[1]);

    expect(view).toEqual({
      deck,
      cards: [{ id: 'c1', steps: [{ label: 'Flashcard', front: 'el perro', back: 'the dog' }] }],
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
    const view = toCardsViewData(deck, [
      { id: 'c1', steps: [step('Other', data)] },
    ] as Parameters<typeof toCardsViewData>[1]);

    expect(view.cards[0]?.steps).toEqual([{ label: 'Other', front: null, back: null }]);
  });

  it('should keep only what the view needs from the deck', () => {
    const view = toCardsViewData(
      { ...deck, description: 'secret notes', userId: 'u1' } as typeof deck,
      [],
    );

    expect(view).toEqual({ deck, cards: [], total: 0 });
  });

  it('should keep the first cards up to the limit and count them all', () => {
    const cards = ['c1', 'c2', 'c3'].map((id) => ({ id, steps: [] }));
    const view = toCardsViewData(deck, cards as unknown as Parameters<typeof toCardsViewData>[1], 2);

    expect(view.cards.map((card) => card.id)).toEqual(['c1', 'c2']);
    expect(view.total).toBe(3);
  });
});
