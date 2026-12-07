ALTER TABLE "steps" DROP CONSTRAINT "steps_type_valid";--> statement-breakpoint
ALTER TABLE "steps" ALTER COLUMN "step_type_version_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "steps" DROP COLUMN "type";