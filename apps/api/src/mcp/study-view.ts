import { randomInt } from 'node:crypto';
import type { CardsPreviewSource, StudyData } from '@repo/mcp-ui/contract';
import { STUDY_SHOWS } from '@repo/mcp-ui/contract';
import { z } from 'zod';
import type { StudyCards } from '../reviews/reviews.service';

// A review stores its seed in a Postgres integer, so a seed is drawn from that range.
const SEED_LIMIT = 2 ** 31;

/** study_cards' structuredContent, as advertised in its outputSchema. */
export const studyOutput = z.object({
  deck: z.object({ id: z.string(), name: z.string() }),
  cards: z.array(
    z.object({
      id: z.string(),
      seed: z
        .number()
        .int()
        .describe("What every step of the card gets as render's seed"),
      steps: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          source: z
            .string()
            .describe('A key of sources: the code that draws this step'),
          data: z.record(z.string(), z.unknown()),
          show: z
            .enum(STUDY_SHOWS)
            .describe(
              'ask: the step is due and the user answers it. note: it is not due and is only shown',
            ),
        }),
      ),
    }),
  ),
  total: z
    .number()
    .int()
    .describe(
      'How many cards of the deck are due, which may be more than are here',
    ),
  sources: z
    .record(
      z.string(),
      z.object({
        name: z.string().describe("The step type's name"),
        code: z.object({ html: z.string(), css: z.string(), js: z.string() }),
        saved: z.object({ versionId: z.string(), version: z.number().int() }),
      }),
    )
    .describe('The code the steps are drawn with, each sent once'),
}) satisfies z.ZodType<StudyData>;

/**
 * What the study view plays: the due cards, each with a fresh seed, and the
 * code of every step type version their steps name, each once.
 */
export function toStudyData(study: StudyCards): StudyData {
  const sources = study.versions.map(
    ({ version, stepTypeName }): [string, CardsPreviewSource] => [
      version.id,
      {
        name: stepTypeName,
        code: { html: version.html, css: version.css, js: version.js },
        saved: { versionId: version.id, version: version.version },
      },
    ],
  );
  const known = new Set(sources.map(([id]) => id));

  return {
    deck: study.deck,
    cards: study.cards
      // A card with a step whose code the user may not use cannot be drawn.
      .filter((card) =>
        card.steps.every((step) => known.has(step.stepTypeVersionId)),
      )
      .map((card) => ({
        id: card.id,
        seed: randomInt(SEED_LIMIT),
        steps: card.steps.map(
          ({ id, label, stepTypeVersionId, data, show }) => ({
            id,
            label,
            source: stepTypeVersionId,
            data: data as Record<string, unknown>,
            show,
          }),
        ),
      })),
    total: study.total,
    sources: Object.fromEntries(sources),
  };
}

const count = (howMany: number, one: string): string =>
  `${howMany} ${one}${howMany === 1 ? '' : 's'}`;

/**
 * What the model reads as the tool's answer: what was sent to the user's
 * screen, and what is left for the model to do. The text does not repeat the
 * cards, which are the user's text; a host that also hands the model the
 * structured content shows them to it there. The server cannot tell whether
 * the user's app shows views, so the answer does not claim the user sees them.
 */
export function studyText(data: StudyData): string {
  if (data.cards.length === 0) {
    return data.total === 0
      ? 'Nothing is due in this deck right now. Nothing was sent to play.'
      : 'The due cards of this deck could not be drawn. Read them with get_due_cards instead.';
  }
  const asked = data.cards.reduce(
    (total, card) =>
      total + card.steps.filter((step) => step.show === 'ask').length,
    0,
  );

  return [
    `Sent to the user's screen: ${count(data.cards.length, 'card')} of the ${data.total} due, ` +
      `with ${count(asked, 'step')} to ask, shown one card at a time. A step that is due is asked; ` +
      'a step that is not is shown as a note, after the step before it is answered.',
    'The user rates each step that was asked with buttons in the view. When a card is rated the view saves ' +
      'its review itself, where the app allows it, and tells you which cards it saved: do not call ' +
      'submit_review for those. Where the app does not allow it, the view hands you the ratings instead: ' +
      'save those cards with submit_review exactly as rated. If you hear nothing, ask the user what the view shows.',
    'An app that cannot show views shows the user nothing, so ask what they see if unsure.',
  ].join(' ');
}
