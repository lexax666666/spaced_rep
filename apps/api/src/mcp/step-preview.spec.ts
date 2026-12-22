import { MAX_STEP_CODE_LENGTH } from '@repo/db';
import {
  previewStepParams,
  previewText,
  stepPreviewOutput,
  toStepPreviewData,
  type PreviewVersion,
} from './step-preview';

const VERSION_ID = '01a25bfd-847a-7652-a645-18165e978143';
const code = { html: '<input id="answer">', css: 'input { font-size: 2rem }', js: 'function render() {}' };
const version: PreviewVersion = {
  id: VERSION_ID,
  version: 2,
  html: '<p id="word"></p>',
  css: 'p { color: red }',
  js: 'function render({ data, root }) {}',
  sampleData: { word: 'hola' },
};

describe('previewStepParams', () => {
  it('should take a saved version, and show it in review mode when not told', () => {
    expect(previewStepParams.parse({ versionId: VERSION_ID })).toEqual({ versionId: VERSION_ID, mode: 'review' });
  });

  it('should take unsaved code, with html and css empty when left out', () => {
    expect(previewStepParams.parse({ code: { js: code.js }, mode: 'context' })).toEqual({
      code: { html: '', css: '', js: code.js },
      mode: 'context',
    });
  });

  it.each([
    ['both a version and code', { versionId: VERSION_ID, code }],
    ['neither a version nor code', { data: { word: 'hola' } }],
  ])('should refuse %s, and say to pass one of the two', (_name, input) => {
    const result = previewStepParams.safeParse(input);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Pass versionId or code, one of the two');
  });

  it.each([
    ['a version id that is not a uuid', { versionId: 'latest' }],
    ['code with no js', { code: { html: '<p></p>', js: '  ' } }],
    ['code longer than a version may hold', { code: { js: 'x'.repeat(MAX_STEP_CODE_LENGTH + 1) } }],
    ['a mode it does not know', { versionId: VERSION_ID, mode: 'edit' }],
    ['data that is not an object', { versionId: VERSION_ID, data: ['hola'] }],
  ])('should refuse %s', (_name, input) => {
    expect(previewStepParams.safeParse(input).success).toBe(false);
  });
});

describe('toStepPreviewData', () => {
  it('should show a saved version with its own code and sample data', () => {
    const preview = toStepPreviewData({ versionId: VERSION_ID, mode: 'review' }, version);

    expect(preview).toEqual({
      code: { html: version.html, css: version.css, js: version.js },
      data: { word: 'hola' },
      seed: expect.any(Number) as number,
      mode: 'review',
      saved: { versionId: VERSION_ID, version: 2 },
    });
    expect(stepPreviewOutput.safeParse(preview).success).toBe(true);
  });

  it('should show a saved version with the data passed, in the mode asked for', () => {
    const preview = toStepPreviewData(
      { versionId: VERSION_ID, data: { word: 'gato' }, mode: 'context' },
      version,
    );

    expect(preview.data).toEqual({ word: 'gato' });
    expect(preview.mode).toBe('context');
  });

  it('should show unsaved code as it was passed, saved as nothing', () => {
    const preview = toStepPreviewData({ code, data: { word: 'gato' }, mode: 'review' }, null);

    expect(preview).toMatchObject({ code, data: { word: 'gato' }, mode: 'review', saved: null });
    expect(stepPreviewOutput.safeParse(preview).success).toBe(true);
  });

  it('should give unsaved code no data when none was passed', () => {
    expect(toStepPreviewData({ code, mode: 'review' }, null).data).toEqual({});
  });

  it('should refuse when there is neither a version nor code', () => {
    expect(() => toStepPreviewData({ mode: 'review' }, null)).toThrow('Pass versionId or code, one of the two');
  });

  it('should give a seed a review can store: a whole number that fits a Postgres integer', () => {
    const seeds = Array.from({ length: 50 }, () => toStepPreviewData({ code, mode: 'review' }, null).seed);

    for (const seed of seeds) {
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(2 ** 31);
    }
    expect(new Set(seeds).size).toBeGreaterThan(1);
  });
});

describe('previewText', () => {
  it('should tell the model what was sent to the screen, without sending the code back', () => {
    const saved = toStepPreviewData({ versionId: VERSION_ID, mode: 'context' }, version);
    const unsaved = toStepPreviewData({ code, data: { word: 'gato' }, mode: 'review' }, null);

    expect(previewText(saved, { usedSampleData: true })).toContain(
      "Sent to the user's screen: version 2 in context mode, drawn with its sample data.",
    );
    expect(previewText(saved, { usedSampleData: false })).toContain('drawn with the data you passed.');
    expect(previewText(unsaved, { usedSampleData: false })).toContain(
      "Sent to the user's screen: the unsaved code in review mode. It runs when the user presses Run the step. Nothing was saved.",
    );
    // An app without views shows nothing: the answer must not claim the user sees the step.
    expect(previewText(saved, { usedSampleData: true })).toContain('An app that cannot show views');
    for (const text of [previewText(saved, { usedSampleData: true }), previewText(unsaved, { usedSampleData: false })]) {
      expect(text).not.toContain('function render');
      expect(text).not.toContain('<input');
    }
  });
});
