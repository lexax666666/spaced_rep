import {
  parseBuiltInStepType,
  readBuiltInStepType,
  readBuiltInStepTypes,
} from './built-in-step-types';
import { MAX_STEP_CODE_LENGTH } from './schema';

describe('readBuiltInStepTypes', () => {
  it('should read every folder, the flashcard among them', () => {
    const names = readBuiltInStepTypes().map((stepType) => stepType.name);

    expect(names).toContain('FLASH_CARD_GENERAL');
    expect(new Set(names).size).toBe(names.length);
  });

  it('should hold code that defines render and fits in a version', () => {
    for (const stepType of readBuiltInStepTypes()) {
      expect(stepType.js).toMatch(/function render\s*\(/);
      for (const part of [stepType.html, stepType.css, stepType.js]) {
        expect(part.length).toBeLessThanOrEqual(MAX_STEP_CODE_LENGTH);
      }
    }
  });

  it('should give sample data with every field the schema requires', () => {
    for (const stepType of readBuiltInStepTypes()) {
      const required = stepType.fieldSchema.required;

      expect(Array.isArray(required)).toBe(true);
      expect(Object.keys(stepType.sampleData)).toEqual(
        expect.arrayContaining(required as string[]),
      );
    }
  });
});

describe('readBuiltInStepType', () => {
  const code = { html: '<input>', css: '', js: 'function render() {}' };
  const described = {
    name: 'TYPING',
    description: 'Type the word',
    version: 1,
    fieldSchema: { type: 'object', required: ['word'] },
    sampleData: { word: 'hola' },
  };

  it('should read the flashcard: its name, its version and what a step holds', () => {
    const flashcard = readBuiltInStepType('flash-card-general');

    expect(flashcard.name).toBe('FLASH_CARD_GENERAL');
    expect(flashcard.version).toBe(1);
    // What a model reads to pick a step type for a card.
    expect(flashcard.description).toMatch(/front/);
    expect(flashcard.description).toMatch(/back/);
    expect(flashcard.fieldSchema).toMatchObject({
      type: 'object',
      required: ['front', 'back'],
    });
    expect(flashcard.sampleData).toEqual({
      front: expect.any(String),
      back: expect.any(String),
    });
  });

  it('should refuse a folder that is not there, naming it', () => {
    expect(() => readBuiltInStepType('no-such-type')).toThrow(/no-such-type/);
  });

  it('should say which folder holds a type.json that cannot be read', () => {
    expect(() => parseBuiltInStepType('typing', '{ not json', code)).toThrow(
      /typing\/type\.json/,
    );
    expect(() =>
      parseBuiltInStepType(
        'typing',
        JSON.stringify({ ...described, version: 0 }),
        code,
      ),
    ).toThrow(/typing\/type\.json/);
    expect(() =>
      parseBuiltInStepType(
        'typing',
        JSON.stringify({ ...described, description: undefined }),
        code,
      ),
    ).toThrow(/typing\/type\.json/);
    expect(
      parseBuiltInStepType('typing', JSON.stringify(described), code),
    ).toEqual({ ...described, ...code });
  });

  it('should refuse a name that leaves the folder', () => {
    expect(() => readBuiltInStepType('../drizzle')).toThrow(/not a built-in/);
  });
});
