import { z } from 'zod';
import { MAX_STEPS_PER_CARD } from '../cards/steps.validation';

/** The four answers a user can give, from forgotten to effortless. */
export const REVIEW_RATINGS = ['AGAIN', 'HARD', 'GOOD', 'EASY'] as const;
export type ReviewRating = (typeof REVIEW_RATINGS)[number];

const stepRatingSchema = z.object({
  stepId: z.uuid(),
  // The user's own answer to "how well did you know this step?".
  rating: z.enum(REVIEW_RATINGS),
  // What the step's code reported, from 0 (wrong) to 1 (right). Only a
  // suggestion for the rating; it is recorded and never moves the schedule.
  score: z.number().min(0).max(1).optional(),
});

// Unknown properties are dropped, so a client cannot set a date or an owner.
export const reviewCardSchema = z.object({
  // One rating for each step the user was asked. Steps shown only as notes
  // are left out.
  steps: z
    .array(stepRatingSchema)
    .min(1)
    .max(MAX_STEPS_PER_CARD)
    .refine(
      (ratings) =>
        new Set(ratings.map((rating) => rating.stepId)).size === ratings.length,
      'each step may be rated once',
    ),
});

export type StepRatingDto = z.infer<typeof stepRatingSchema>;
export type ReviewCardDto = z.infer<typeof reviewCardSchema>;

export const DEFAULT_DUE_CARDS = 20;
export const MAX_DUE_CARDS = 50;

/** How many due cards to return, as a tool call sends it: a number. */
export const dueCardsLimit = z
  .number()
  .int()
  .min(1)
  .max(MAX_DUE_CARDS)
  .default(DEFAULT_DUE_CARDS);

// A query string carries text, so the same rule with the text read as a number.
export const dueCardsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_DUE_CARDS)
    .default(DEFAULT_DUE_CARDS),
});
export type DueCardsQuery = z.infer<typeof dueCardsQuerySchema>;

// A study answer carries the code of every step type it draws, so it holds
// fewer cards than a plain list of due cards.
export const DEFAULT_STUDY_CARDS = 10;
export const MAX_STUDY_CARDS = 20;

/** How many due cards to play in one go. */
export const studyCardsLimit = z
  .number()
  .int()
  .min(1)
  .max(MAX_STUDY_CARDS)
  .default(DEFAULT_STUDY_CARDS);
