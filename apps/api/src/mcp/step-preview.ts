import { randomInt } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { STEP_MODES, type StepPreviewData } from '@repo/mcp-ui/contract';
import { z } from 'zod';
import { isPlainObject } from '../common/validation';
import type { StepTypeVersion } from '../repositories/step-types.dao';
import { stepCodeSchema, stepDataSchema } from '../step-types/step-types.dto';

const ONE_OF_THE_TWO = 'Pass versionId or code, one of the two';

// A review stores its seed in a Postgres integer; a preview's seed is drawn
// from the same range, so a step sees the kind of number a review will give it.
const SEED_LIMIT = 2 ** 31;

/** What preview_step takes: a saved version or code that is not saved, never both. */
export const previewStepParams = z
  .object({
    versionId: z
      .uuid()
      .optional()
      .describe('A saved version to show, from list_step_types or from a step of a card'),
    code: stepCodeSchema
      .optional()
      .describe('Code that is not saved, to try before create_step_type or create_step_type_version'),
    data: stepDataSchema
      .optional()
      .describe("The step's data. Left out: a saved version's sample data, and nothing for unsaved code"),
    mode: z
      .enum(STEP_MODES)
      .default('review')
      .describe("'review': the step asks and the user answers. 'context': the step shows with its answer"),
  })
  .refine((params) => (params.versionId === undefined) !== (params.code === undefined), ONE_OF_THE_TWO);

export type PreviewStepParams = z.infer<typeof previewStepParams>;

/** preview_step's structuredContent, as advertised in its outputSchema. */
export const stepPreviewOutput = z.object({
  code: z.object({ html: z.string(), css: z.string(), js: z.string() }),
  data: z.record(z.string(), z.unknown()),
  seed: z.number().int().describe('What render gets as seed'),
  mode: z.enum(STEP_MODES),
  saved: z
    .object({ versionId: z.string(), version: z.number().int() })
    .nullable()
    .describe('The version shown, or null for code that is not saved'),
}) satisfies z.ZodType<StepPreviewData>;

/** What a preview needs of a saved version. */
export type PreviewVersion = Pick<StepTypeVersion, 'id' | 'version' | 'html' | 'css' | 'js' | 'sampleData'>;

/**
 * What the step preview view draws. With a version, the version's code and,
 * unless data was passed, its sample data; without one, the code that was
 * passed. Either way with a fresh seed.
 */
export function toStepPreviewData(params: PreviewStepParams, version: PreviewVersion | null): StepPreviewData {
  const shared = { mode: params.mode, seed: randomInt(SEED_LIMIT) };
  if (version) {
    return {
      code: { html: version.html, css: version.css, js: version.js },
      // The column holds any JSON; a version saved through the api has an object.
      data: params.data ?? (isPlainObject(version.sampleData) ? version.sampleData : {}),
      saved: { versionId: version.id, version: version.version },
      ...shared,
    };
  }
  if (!params.code) {
    // previewStepParams refuses this; said again for a caller that skipped it.
    throw new BadRequestException(ONE_OF_THE_TWO);
  }
  return { code: params.code, data: params.data ?? {}, saved: null, ...shared };
}

/**
 * What the model reads as the tool's answer: what was sent to the user's
 * screen. The code is left out; the model sent it, or can read it with
 * get_step_type_version. The server cannot tell whether the user's app shows
 * views, so the answer does not claim the user sees the step.
 */
export function previewText(preview: StepPreviewData, { usedSampleData }: { usedSampleData: boolean }): string {
  const sent = preview.saved
    ? `Sent to the user's screen: version ${preview.saved.version} in ${preview.mode} mode, ` +
      `drawn with ${usedSampleData ? 'its sample data' : 'the data you passed'}.`
    : `Sent to the user's screen: the unsaved code in ${preview.mode} mode. ` +
      'It runs when the user presses Run the step. Nothing was saved.';
  return (
    `${sent} An app that cannot show views shows the user nothing, so ask what they see if unsure. ` +
    'If the code fails, the error shows under the step and, where the app allows it, is passed on to you.'
  );
}
