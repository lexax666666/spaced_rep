import { z } from 'zod';
import { MAX_STEP_LABEL_LENGTH } from '../cards/steps.validation';

/**
 * What a model fills in for a step, whatever draws it. CardsService checks
 * each step again, with the rules the REST routes use.
 */
export const stepContentParams = {
  label: z
    .string()
    .trim()
    .min(1)
    .max(MAX_STEP_LABEL_LENGTH)
    .describe('A short name for the step, such as "Flashcard"'),
  data: z
    .record(z.string(), z.unknown())
    .describe(
      "What the step shows, in the shape its step type's fieldSchema and sampleData describe. " +
        'For the built-in FLASH_CARD_GENERAL type: { "front": "...", "back": "..." }',
    ),
};

/** A step to save: it names the saved step type version that draws it. */
export const stepParams = z.object({
  stepTypeVersionId: z
    .uuid()
    .describe('Which step type version draws this step: latestVersion.id from list_step_types'),
  ...stepContentParams,
});
