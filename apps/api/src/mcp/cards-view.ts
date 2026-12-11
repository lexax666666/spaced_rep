import type { CardsViewData } from '@repo/mcp-ui/contract';
import { z } from 'zod';
import type { CardWithSteps } from '../cards/cards.service';

const nullableText = z.string().nullable();

/** list_cards' structuredContent, as advertised in its outputSchema. */
export const cardsViewOutput = z.object({
  deck: z.object({ id: z.string(), name: z.string() }),
  cards: z.array(
    z.object({
      id: z.string(),
      steps: z.array(
        z.object({
          label: z.string(),
          front: nullableText.describe('The question side, or null if the step is not a flashcard'),
          back: nullableText.describe('The answer side, or null if the step is not a flashcard'),
        }),
      ),
    }),
  ),
  nextCursor: z
    .string()
    .nullable()
    .describe('Pass as cursor to get the cards after these; null when these are the last'),
  total: z.number().int().describe('How many cards the deck has; cards holds one page of them'),
}) satisfies z.ZodType<CardsViewData>;

function flashcardSides(data: unknown): { front: string | null; back: string | null } {
  if (typeof data === 'object' && data !== null) {
    const { front, back } = data as Record<string, unknown>;
    if (typeof front === 'string' && typeof back === 'string') {
      return { front, back };
    }
  }
  return { front: null, back: null };
}

/** One page of a deck's cards, as CardsService.findPage returns it. */
export interface CardsViewSource {
  deck: { id: string; name: string };
  cards: Pick<CardWithSteps, 'id' | 'steps'>[];
  nextCursor: string | null;
  total: number;
}

/**
 * What the cards view draws: the deck's name, one page of cards with each
 * step as text, the cursor for the next page, and how many cards the deck has.
 */
export function toCardsViewData({ deck, cards, nextCursor, total }: CardsViewSource): CardsViewData {
  return {
    deck: { id: deck.id, name: deck.name },
    cards: cards.map((card) => ({
      id: card.id,
      steps: card.steps.map((step) => ({ label: step.label, ...flashcardSides(step.data) })),
    })),
    nextCursor,
    total,
  };
}
