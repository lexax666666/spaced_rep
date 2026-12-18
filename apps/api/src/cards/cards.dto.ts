import { z } from 'zod';
import { isUuid } from '../common/validation';
import {
  stepCodeSchema,
  stepTypeNameSchema,
} from '../step-types/step-types.dto';
import {
  MAX_STEPS_PER_CARD,
  stepContentFields,
  stepsSchema,
} from './steps.validation';

export const createCardSchema = z.object({
  // Omit for a card built by hand rather than from a template.
  templateId: z.custom<string>(isUuid, 'must be a UUID').nullable().optional(),
  steps: stepsSchema.default([]),
});

export const updateCardSchema = z.object({
  // The card's full list of steps, in order. A step sent with its id is kept;
  // existing steps left out are deleted.
  steps: stepsSchema,
});

export const MAX_CARDS_PER_BATCH = 100;

export const createCardsBatchSchema = z.object({
  // Each card needs at least one step: a batch is for cards with content.
  cards: z
    .array(z.object({ steps: stepsSchema.min(1) }), 'must be an array')
    .min(1)
    .max(MAX_CARDS_PER_BATCH),
  // Run every check a save would, and save nothing.
  dryRun: z.boolean().default(false),
});

// A preview shows cards before they are saved. A draft is step type code
// that is not saved yet, named so steps can say it draws them.
export const MAX_PREVIEW_DRAFTS = 5;
// How many step type versions and drafts one preview carries the code of,
// and how much code that may be in all. One version can hold 300,000
// characters; a deck's cards are drawn by a few small ones.
export const MAX_PREVIEW_SOURCES = 10;
export const MAX_PREVIEW_CODE_LENGTH = 500_000;

const ONE_SOURCE = 'must name stepTypeVersionId or draft, one of the two';

const previewStepSchema = z
  .object({
    // A saved version, as a save takes it,
    stepTypeVersionId: z.custom<string>(isUuid, 'must be a UUID').optional(),
    // or the name of a draft sent along.
    // Held to the rules of a step type's name: it becomes one when saved.
    draft: stepTypeNameSchema.optional(),
    ...stepContentFields,
  })
  .refine(
    (step) =>
      (step.stepTypeVersionId === undefined) !== (step.draft === undefined),
    ONE_SOURCE,
  );

export const previewCardsSchema = z.object({
  // The deck the cards are meant for, if there is one yet.
  deckId: z.custom<string>(isUuid, 'must be a UUID').optional(),
  cards: z
    .array(
      z.object({
        steps: z
          .array(previewStepSchema, 'must be an array')
          .min(1)
          .max(MAX_STEPS_PER_CARD),
      }),
      'must be an array',
    )
    .min(1)
    .max(MAX_CARDS_PER_BATCH),
  drafts: z
    .array(
      z.object({
        name: stepTypeNameSchema,
        ...stepCodeSchema.shape,
      }),
      'must be an array',
    )
    .max(MAX_PREVIEW_DRAFTS)
    .default([]),
});

// What clients send. Parsing fills in defaults, so the input types are looser.
export type CreateCardDto = z.input<typeof createCardSchema>;
export type UpdateCardDto = z.input<typeof updateCardSchema>;
export type CreateCardsBatchDto = z.input<typeof createCardsBatchSchema>;
export type PreviewCardsDto = z.input<typeof previewCardsSchema>;
export type PreviewCards = z.output<typeof previewCardsSchema>;
export type StepDto = CreateCardDto extends { steps?: (infer S)[] } ? S : never;
