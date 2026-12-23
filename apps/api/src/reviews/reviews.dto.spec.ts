import { reviewCardSchema } from './reviews.dto';

const STEP_A = '00000000-0000-7000-8000-00000000000a';
const STEP_B = '00000000-0000-7000-8000-00000000000b';

const parse = (input: unknown) => reviewCardSchema.safeParse(input);

describe('reviewCardSchema', () => {
  it('should accept a rating for each step, with or without a score', () => {
    const result = parse({
      steps: [
        { stepId: STEP_A, rating: 'GOOD', score: 0.8 },
        { stepId: STEP_B, rating: 'AGAIN' },
      ],
    });

    expect(result.success).toBe(true);
  });

  it.each(['AGAIN', 'HARD', 'GOOD', 'EASY'])(
    'should accept the rating %s',
    (rating) => {
      expect(parse({ steps: [{ stepId: STEP_A, rating }] }).success).toBe(true);
    },
  );

  it('should drop properties it does not know', () => {
    const result = parse({
      userId: 'someone-else',
      steps: [{ stepId: STEP_A, rating: 'GOOD', nextReviewAt: '2030-01-01' }],
    });

    expect(result.data).toEqual({
      steps: [{ stepId: STEP_A, rating: 'GOOD' }],
    });
  });

  it.each([
    ['no steps', { steps: [] }],
    ['steps that are not a list', { steps: 'GOOD' }],
    ['a missing steps list', {}],
    [
      'a step id that is not a UUID',
      { steps: [{ stepId: '42', rating: 'GOOD' }] },
    ],
    [
      'a rating that does not exist',
      { steps: [{ stepId: STEP_A, rating: 'PERFECT' }] },
    ],
    ['a rating given as a number', { steps: [{ stepId: STEP_A, rating: 3 }] }],
    ['a missing rating', { steps: [{ stepId: STEP_A }] }],
    [
      'a score above 1',
      { steps: [{ stepId: STEP_A, rating: 'GOOD', score: 1.5 }] },
    ],
    [
      'a score below 0',
      { steps: [{ stepId: STEP_A, rating: 'GOOD', score: -0.1 }] },
    ],
    [
      'the same step twice',
      {
        steps: [
          { stepId: STEP_A, rating: 'GOOD' },
          { stepId: STEP_A, rating: 'AGAIN' },
        ],
      },
    ],
    [
      'more steps than a card can have',
      {
        steps: Array.from({ length: 51 }, (_, index) => ({
          stepId: `00000000-0000-7000-8000-${String(index).padStart(12, '0')}`,
          rating: 'GOOD',
        })),
      },
    ],
  ])('should refuse %s', (_name, input) => {
    expect(parse(input).success).toBe(false);
  });
});
