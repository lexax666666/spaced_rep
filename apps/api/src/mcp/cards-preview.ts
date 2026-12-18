import { randomInt } from 'node:crypto';
import type { CardsPreviewData, CardsPreviewSource } from '@repo/mcp-ui/contract';
import { z } from 'zod';
import { MAX_CARDS_PER_BATCH, MAX_PREVIEW_DRAFTS } from '../cards/cards.dto';
import type { CheckedCardsPreview } from '../cards/cards.service';
import { MAX_STEPS_PER_CARD } from '../cards/steps.validation';
import { MAX_STEP_TYPE_NAME_LENGTH, stepCodeSchema } from '../step-types/step-types.dto';
import { stepContentParams } from './card-step-params';

const ONE_OF_THE_TWO = 'Name stepTypeVersionId or draft, one of the two';

// A review stores its seed in a Postgres integer; a preview's seed is drawn
// from the same range, so a step sees the kind of number a review will give it.
const SEED_LIMIT = 2 ** 31;

// CardsService holds a draft's name to the rules of a step type's name.
const draftName = z.string().trim().min(1).max(MAX_STEP_TYPE_NAME_LENGTH);

const previewStep = z
  .object({
    stepTypeVersionId: z
      .uuid()
      .optional()
      .describe('The saved step type version that draws this step: latestVersion.id from list_step_types'),
    draft: draftName
      .optional()
      .describe('Or the name of a draft in drafts, for a step type that is not saved yet'),
    ...stepContentParams,
  })
  .refine((step) => (step.stepTypeVersionId === undefined) !== (step.draft === undefined), ONE_OF_THE_TWO);

/** What preview_cards takes: the cards create_cards would take, and the drafts some of their steps use. */
export const previewCardsParams = z.object({
  deckId: z
    .uuid()
    .optional()
    .describe('The deck the cards are meant for, when it exists already. It is checked and shown; nothing is added to it'),
  cards: z
    .array(
      z.object({
        steps: z
          .array(previewStep)
          .min(1)
          .max(MAX_STEPS_PER_CARD)
          .describe('The steps of one card, in the order they are asked'),
      }),
    )
    .min(1)
    .max(MAX_CARDS_PER_BATCH)
    .describe(
      `1 to ${MAX_CARDS_PER_BATCH} cards, exactly as create_cards will be given them, so the user sees what will be saved`,
    ),
  drafts: z
    .array(
      z.object({
        name: draftName.describe('What the steps call this draft'),
        ...stepCodeSchema.shape,
      }),
    )
    .max(MAX_PREVIEW_DRAFTS)
    .default([])
    .describe(
      'Step type code that is not saved yet, for cards that need a step type the user does not have. ' +
        'Written like the code create_step_type takes; preview_step describes how it runs',
    ),
});

export type PreviewCardsParams = z.infer<typeof previewCardsParams>;

const sourceOutput = z.object({
  name: z.string().describe("The step type's name, or the draft's"),
  code: z.object({ html: z.string(), css: z.string(), js: z.string() }),
  saved: z
    .object({ versionId: z.string(), version: z.number().int() })
    .nullable()
    .describe('The version this code is, or null for a draft'),
});

/** preview_cards' structuredContent, as advertised in its outputSchema. */
export const cardsPreviewOutput = z.object({
  deck: z
    .object({ id: z.string(), name: z.string() })
    .nullable()
    .describe('The deck the cards are meant for, when the call named one'),
  cards: z.array(
    z.object({
      seed: z.number().int().describe("What every step of the card gets as render's seed"),
      steps: z.array(
        z.object({
          label: z.string(),
          source: z.string().describe('A key of sources: the code that draws this step'),
          data: z.record(z.string(), z.unknown()),
        }),
      ),
    }),
  ),
  sources: z
    .record(z.string(), sourceOutput)
    .describe('The code the steps are drawn with, each sent once'),
}) satisfies z.ZodType<CardsPreviewData>;

// A version's key is its id, which is a UUID; a draft's can never be one.
const draftKey = (name: string): string => `draft:${name}`;

/**
 * What the card preview view draws: the cards, each with a fresh seed, and
 * the code of every version and draft their steps name, each once.
 */
export function toCardsPreviewData(preview: CheckedCardsPreview): CardsPreviewData {
  const sources: [string, CardsPreviewSource][] = [
    ...preview.versions.map(({ version, stepTypeName }): [string, CardsPreviewSource] => [
      version.id,
      {
        name: stepTypeName,
        code: { html: version.html, css: version.css, js: version.js },
        saved: { versionId: version.id, version: version.version },
      },
    ]),
    ...preview.drafts.map(({ name, html, css, js }): [string, CardsPreviewSource] => [
      draftKey(name),
      { name, code: { html, css, js }, saved: null },
    ]),
  ];

  return {
    deck: preview.deck,
    cards: preview.cards.map((card) => ({
      seed: randomInt(SEED_LIMIT),
      steps: card.steps.map(({ label, data, stepTypeVersionId, draft }) => ({
        label,
        // Postgres reads a UUID in either case and returns it in lower case.
        source: stepTypeVersionId ? stepTypeVersionId.toLowerCase() : draftKey(draft ?? ''),
        data,
      })),
    })),
    sources: Object.fromEntries(sources),
  };
}

const count = (howMany: number, one: string): string => `${howMany} ${one}${howMany === 1 ? '' : 's'}`;

/**
 * What the model reads as the tool's answer: what was sent to the user's
 * screen and what was checked. The text does not repeat the cards and the
 * code, which the model sent or can read, nor the deck's name, which is the
 * user's text; a host that also hands the model the structured content shows
 * them to it there. The server cannot tell whether the user's app shows
 * views, so the answer does not claim the user sees the cards.
 */
export function cardsPreviewText(
  data: CardsPreviewData,
  { unusedDrafts }: { unusedDrafts: number } = { unusedDrafts: 0 },
): string {
  const steps = data.cards.reduce((total, card) => total + card.steps.length, 0);
  const withDraft = data.cards.filter((card) =>
    card.steps.some((step) => data.sources[step.source]?.saved === null),
  ).length;

  return [
    `Sent to the user's screen: ${count(data.cards.length, 'card')} (${count(steps, 'step')}), ` +
      'shown one card at a time, each step drawn by its step type and the next step showing once the one before it is answered. Nothing was saved.',
    withDraft > 0
      ? `${withDraft} of the cards use a draft: those run when the user presses Run the cards, and the user can read a draft's code there first.`
      : '',
    unusedDrafts === 1 ? '1 draft was left out: no step uses it.' : '',
    unusedDrafts > 1 ? `${unusedDrafts} drafts were left out: no step uses them.` : '',
    `Checked: every step type version is one the user may use${data.deck ? ', and the deck is theirs' : ''}. ` +
      "A step's data is not checked against its step type's fieldSchema: a step that cannot draw its data shows an error.",
    'An app that cannot show views shows the user nothing, so ask what they see if unsure. ' +
      "If a step's code fails, the error shows under the step and, where the app allows it, is passed on to you.",
    withDraft > 0
      ? 'Save only after the user has seen the cards and said yes: first the draft, with create_step_type, then the cards, with create_cards, their steps naming the new version.'
      : 'Save with create_cards only after the user has seen the cards and said yes.',
  ]
    .filter(Boolean)
    .join(' ');
}
