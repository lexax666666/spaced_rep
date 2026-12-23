ALTER TABLE "review_step_results" ADD COLUMN "before_last_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "before_next_review_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "before_last_rating" "review_rating";--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "before_fsrs_stability" double precision;--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "before_fsrs_difficulty" double precision;--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "before_fsrs_state" "fsrs_state";--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "before_fsrs_step" integer;--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "before_fsrs_lapses" integer;--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "before_review_count" integer;