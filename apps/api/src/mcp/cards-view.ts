import { CARDS_VIEW_DEFAULT_LIMIT, type CardsViewData } from '@repo/mcp-ui/contract';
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
  total: z.number().int().describe('How many cards the deck has; cards may hold fewer'),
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

/**
 * What the cards view draws: the deck's name, the first `limit` cards with
 * each step as text, and how many cards the deck has in all.
 */
export function toCardsViewData(
  deck: { id: string; name: string },
  cards: Pick<CardWithSteps, 'id' | 'steps'>[],
  limit: number = CARDS_VIEW_DEFAULT_LIMIT,
): CardsViewData {
  return {
    deck: { id: deck.id, name: deck.name },
    cards: cards.slice(0, limit).map((card) => ({
      id: card.id,
      steps: card.steps.map((step) => ({ label: step.label, ...flashcardSides(step.data) })),
    })),
    total: cards.length,
  };
}
