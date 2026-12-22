import { BadRequestException } from '@nestjs/common';
import {
  MAX_STEPS_PER_CARD,
  MAX_STEP_DATA_DEPTH,
  MAX_STEP_LABEL_LENGTH,
  parseSteps,
} from './steps.validation';

describe('parseSteps', () => {
  const versionId = '0198a1b2-c3d4-7e5f-8a6b-0123456789cd';
  const validStep = {
    stepTypeVersionId: versionId,
    label: 'Meaning',
    data: { a: 1 },
  };
  const stepId = '0198a1b2-c3d4-7e5f-8a6b-0123456789ab';

  it('should return the steps with only the known fields', () => {
    const result = parseSteps([{ ...validStep, id: stepId, extra: 'x' }]);

    expect(result).toEqual([{ ...validStep, id: stepId }]);
  });

  it('should leave id out when none is given', () => {
    expect(parseSteps([validStep])[0]).not.toHaveProperty('id');
  });

  describe('how deep data may nest', () => {
    // { a: { a: ... { a: 1 } } }, with `levels` objects one inside the other.
    const nested = (levels: number): Record<string, unknown> => {
      let value: Record<string, unknown> = { a: 1 };
      for (let level = 1; level < levels; level += 1) value = { a: value };
      return value;
    };

    it('should accept data nested as deep as the limit', () => {
      const data = nested(MAX_STEP_DATA_DEPTH);

      expect(parseSteps([{ ...validStep, data }])[0].data).toEqual(data);
    });

    it('should refuse data nested one level deeper', () => {
      expect(() =>
        parseSteps([{ ...validStep, data: nested(MAX_STEP_DATA_DEPTH + 1) }]),
      ).toThrow(`must not nest deeper than ${MAX_STEP_DATA_DEPTH} levels`);
    });

    it('should refuse very deep data with a 400, not a crash', () => {
      let list: unknown = [];
      for (let level = 0; level < 100_000; level += 1) list = [list];

      expect(() =>
        parseSteps([{ ...validStep, data: { list } }]),
      ).toThrow(BadRequestException);
    });
  });

  it('should accept an empty list', () => {
    expect(parseSteps([])).toEqual([]);
  });

  it.each([
    ['steps is not an array', { steps: 'x' }.steps],
    ['a step is not an object', ['x']],
    ['a step is null', [null]],
    ['id is null', [{ ...validStep, id: null }]],
    ['id is not a UUID', [{ ...validStep, id: 'abc' }]],
    ['stepTypeVersionId is missing', [{ label: 'Meaning', data: {} }]],
    [
      'stepTypeVersionId is not a UUID',
      [{ ...validStep, stepTypeVersionId: 'RICH_TEXT' }],
    ],
    ['stepTypeVersionId is null', [{ ...validStep, stepTypeVersionId: null }]],
    ['label is missing', [{ stepTypeVersionId: versionId, data: {} }]],
    ['label is blank', [{ ...validStep, label: ' ' }]],
    [
      'label is too long',
      [{ ...validStep, label: 'x'.repeat(MAX_STEP_LABEL_LENGTH + 1) }],
    ],
    ['label contains a NUL character', [{ ...validStep, label: 'a\u0000b' }]],
    ['data is a string', [{ ...validStep, data: 'text' }]],
    ['data is an array', [{ ...validStep, data: [] }]],
    ['data is null', [{ ...validStep, data: null }]],
    [
      'data contains a NUL character',
      [{ ...validStep, data: { nested: ['a\u0000b'] } }],
    ],
    [
      'an id is repeated',
      [
        { ...validStep, id: stepId },
        { ...validStep, id: stepId },
      ],
    ],
    [
      'there are too many steps',
      Array.from({ length: MAX_STEPS_PER_CARD + 1 }, () => validStep),
    ],
  ])('should reject when %s', (_case, input) => {
    expect(() => parseSteps(input)).toThrow(BadRequestException);
  });

  it('should name the offending step in the message', () => {
    expect(() => parseSteps([validStep, { ...validStep, data: 1 }])).toThrow(
      'steps[1].data: must be a JSON object',
    );
  });
});
