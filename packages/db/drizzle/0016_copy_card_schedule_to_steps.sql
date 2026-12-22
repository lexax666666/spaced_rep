-- Custom SQL migration file, put your code below! --

-- Each step starts with its card's schedule, so nothing a user has already
-- learned is asked again from the beginning. A card that was never reviewed
-- is skipped: its steps already hold the same values as defaults.
-- One statement: these tables are small. No route reviews a card yet, so no
-- card's schedule can change between this copy and the code that reads steps.
UPDATE "steps"
SET
  "last_reviewed_at" = "cards"."last_reviewed_at",
  "next_review_at" = "cards"."next_review_at",
  "last_rating" = "cards"."last_rating",
  "fsrs_stability" = "cards"."fsrs_stability",
  "fsrs_difficulty" = "cards"."fsrs_difficulty",
  "fsrs_state" = "cards"."fsrs_state",
  "fsrs_step" = "cards"."fsrs_step",
  "fsrs_lapses" = "cards"."fsrs_lapses",
  "review_count" = "cards"."review_count"
FROM "cards"
WHERE "cards"."id" = "steps"."card_id"
  AND (
    "cards"."review_count" > 0
    OR "cards"."last_reviewed_at" IS NOT NULL
    OR "cards"."next_review_at" IS NOT NULL
  );
