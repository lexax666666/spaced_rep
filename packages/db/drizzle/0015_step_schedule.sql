ALTER TABLE "steps" ADD COLUMN "last_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "steps" ADD COLUMN "next_review_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "steps" ADD COLUMN "last_rating" "review_rating";--> statement-breakpoint
ALTER TABLE "steps" ADD COLUMN "fsrs_stability" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "steps" ADD COLUMN "fsrs_difficulty" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "steps" ADD COLUMN "fsrs_state" "fsrs_state" DEFAULT 'NEW' NOT NULL;--> statement-breakpoint
ALTER TABLE "steps" ADD COLUMN "fsrs_step" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "steps" ADD COLUMN "fsrs_lapses" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "steps" ADD COLUMN "review_count" integer DEFAULT 0 NOT NULL;