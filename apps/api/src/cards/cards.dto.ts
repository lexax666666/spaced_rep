import { z } from 'zod';
import { isUuid } from '../common/validation';
import { stepsSchema } from './steps.validation';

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

// What clients send. Parsing fills in defaults, so the input types are looser.
export type CreateCardDto = z.input<typeof createCardSchema>;
export type UpdateCardDto = z.input<typeof updateCardSchema>;
export type CreateCardsBatchDto = z.input<typeof createCardsBatchSchema>;
export type StepDto = CreateCardDto extends { steps?: (infer S)[] } ? S : never;
