import { z } from 'zod';
import {
  containsNul,
  isNestedDeeperThan,
  isPlainObject,
  isUuid,
  nonBlankText,
  parseWith,
} from '../common/validation';
import { SyncStepInput } from '../repositories/steps.dao';

export const MAX_STEPS_PER_CARD = 50;
export const MAX_STEP_LABEL_LENGTH = 200;
// How many objects and arrays a step's data may hold one inside the other.
export const MAX_STEP_DATA_DEPTH = 32;

const stepSchema = z.object({
  // Only on update: the id of an existing step to keep.
  id: z.custom<string>(isUuid, 'must be a UUID').optional(),
  // Which version of a step type draws this step. GET /step-types lists them.
  stepTypeVersionId: z.custom<string>(isUuid, 'must be a UUID'),
  label: nonBlankText(MAX_STEP_LABEL_LENGTH),
  // What the step shows. Not yet checked against the type's field schema.
  data: z
    .custom<Record<string, unknown>>(isPlainObject, 'must be a JSON object')
    .refine(
      (value) => !isNestedDeeperThan(value, MAX_STEP_DATA_DEPTH),
      `must not nest deeper than ${MAX_STEP_DATA_DEPTH} levels`,
    )
    // Skipped for data that is too deep: it is refused above, and turning it
    // into text to look for NUL would overflow the stack.
    .refine(
      (value) =>
        isNestedDeeperThan(value, MAX_STEP_DATA_DEPTH) || !containsNul(value),
      'must not contain NUL characters',
    ),
});

export const stepsSchema = z
  .array(stepSchema, 'must be an array')
  .max(MAX_STEPS_PER_CARD)
  .refine((steps) => {
    const ids = steps.flatMap((step) => (step.id ? [step.id] : []));
    return new Set(ids).size === ids.length;
  }, 'must not repeat an id');

/**
 * Validates the `steps` field of a request body and returns it typed, with
 * unknown properties removed. Throws BadRequestException on the first problem.
 */
export function parseSteps(input: unknown): SyncStepInput[] {
  return parseWith(z.object({ steps: stepsSchema }), { steps: input }).steps;
}
