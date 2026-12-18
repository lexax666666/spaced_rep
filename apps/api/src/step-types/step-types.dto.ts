import { MAX_STEP_CODE_LENGTH, STEP_PERMISSIONS } from '@repo/db';
import { z } from 'zod';
import {
  containsNul,
  isNestedDeeperThan,
  text,
} from '../common/validation';

export const MAX_STEP_TYPE_NAME_LENGTH = 100;
export const MAX_STEP_TYPE_DESCRIPTION_LENGTH = 2000;
// How many objects and arrays a field schema or sample data may hold one
// inside the other, and how long each may be once written as JSON.
export const MAX_STEP_TYPE_JSON_DEPTH = 32;
export const MAX_STEP_TYPE_JSON_LENGTH = 100_000;
// How much one account may store, so a client stuck in a loop stops somewhere.
export const MAX_STEP_TYPES_PER_USER = 200;
export const MAX_VERSIONS_PER_STEP_TYPE = 200;

// Control characters, and invisible ones such as zero-width spaces and the
// marks that reverse text direction: two names must not look alike.
const CONTROL_OR_INVISIBLE = /[\p{Cc}\p{Cf}]/u;

// HTML, CSS or JS of a step type: stored as text, never run by the api.
const code = text(MAX_STEP_CODE_LENGTH);

// A JSON object Postgres can store, of a bounded size. The depth is checked
// first: writing very deep data as JSON to measure it would overflow the stack.
const jsonObject = z
  .record(z.string(), z.unknown(), 'must be a JSON object')
  .refine(
    (value) => !isNestedDeeperThan(value, MAX_STEP_TYPE_JSON_DEPTH),
    `must not nest deeper than ${MAX_STEP_TYPE_JSON_DEPTH} levels`,
  )
  .refine((value) => !containsNul(value), 'must not contain NUL characters')
  .refine(
    (value) =>
      isNestedDeeperThan(value, MAX_STEP_TYPE_JSON_DEPTH) ||
      JSON.stringify(value).length <= MAX_STEP_TYPE_JSON_LENGTH,
    `must be at most ${MAX_STEP_TYPE_JSON_LENGTH} characters as JSON`,
  );

// The code of one version.
const codeFields = {
  html: code.default('').describe('Markup placed inside the step before render runs'),
  css: code.default('').describe('Styles for the step'),
  js: code
    .refine((value) => value.trim() !== '', 'must not be empty')
    .describe('Must define render({ data, seed, root, step, mode })'),
};

/** A version's code on its own, under the limits a saved version has. */
export const stepCodeSchema = z.object(codeFields);

/** A step's data, or a version's sample data: a JSON object of a bounded size. */
export const stepDataSchema = jsonObject;

// What one version of a step type holds.
const versionFields = {
  ...codeFields,
  fieldSchema: jsonObject.describe(
    "A JSON Schema for a step's data: which fields a card author fills in",
  ),
  sampleData: jsonObject.describe(
    'Example data that matches fieldSchema, for previews',
  ),
  permissions: z
    .array(z.enum(STEP_PERMISSIONS))
    .default([])
    .describe('App services the code may ask for'),
};

/**
 * A step type's name, also before it is saved. NFKC folds look-alike forms
 * into one, so "Ｔyping" is "Typing".
 */
export const stepTypeNameSchema = text(MAX_STEP_TYPE_NAME_LENGTH)
  .normalize('NFKC')
  .trim()
  .min(1, 'must not be blank')
  .refine(
    (value) => !CONTROL_OR_INVISIBLE.test(value),
    'must not contain control or invisible characters',
  );

export const createStepTypeSchema = z.object({
  name: stepTypeNameSchema.describe('Used once per user, whatever its capitals'),
  description: text(MAX_STEP_TYPE_DESCRIPTION_LENGTH)
    .default('')
    .describe('What the step type is for'),
  ...versionFields,
  // Run every check a save would, and save nothing.
  dryRun: z.boolean().default(false),
});

export const createStepTypeVersionSchema = z.object({
  // The version the change was based on. If a newer one exists by now, the
  // save is refused instead of silently replacing someone's newer work.
  expectedVersion: z
    .number('must be a number')
    .int()
    .min(1)
    .describe('The newest version number you read before making this change'),
  ...versionFields,
});

// What clients send. Parsing fills in defaults, so the input types are looser.
export type CreateStepTypeDto = z.input<typeof createStepTypeSchema>;
export type CreateStepTypeVersionDto = z.input<
  typeof createStepTypeVersionSchema
>;
