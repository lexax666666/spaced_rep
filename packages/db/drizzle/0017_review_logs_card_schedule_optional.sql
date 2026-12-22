ALTER TABLE "review_logs" ALTER COLUMN "state" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "due_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "stability" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "difficulty" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "elapsed_days" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "last_elapsed_days" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "scheduled_days" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "review_logs" ALTER COLUMN "learning_step" DROP NOT NULL;