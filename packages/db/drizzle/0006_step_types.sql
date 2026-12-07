ALTER TABLE "custom_step_type_versions" RENAME TO "step_type_versions";--> statement-breakpoint
ALTER TABLE "custom_step_types" RENAME TO "step_types";--> statement-breakpoint
ALTER TABLE "steps" RENAME COLUMN "custom_step_type_version_id" TO "step_type_version_id";--> statement-breakpoint
ALTER TABLE "steps" RENAME COLUMN "value" TO "data";--> statement-breakpoint
ALTER TABLE "step_type_versions" DROP CONSTRAINT "custom_step_type_versions_step_type_id_version_unique";--> statement-breakpoint
ALTER TABLE "step_type_versions" DROP CONSTRAINT "custom_step_type_versions_version_positive";--> statement-breakpoint
ALTER TABLE "step_type_versions" DROP CONSTRAINT "custom_step_type_versions_html_length";--> statement-breakpoint
ALTER TABLE "step_type_versions" DROP CONSTRAINT "custom_step_type_versions_css_length";--> statement-breakpoint
ALTER TABLE "step_type_versions" DROP CONSTRAINT "custom_step_type_versions_js_length";--> statement-breakpoint
ALTER TABLE "step_type_versions" DROP CONSTRAINT "custom_step_type_versions_field_schema_is_object";--> statement-breakpoint
ALTER TABLE "steps" DROP CONSTRAINT "steps_custom_version_matches_type";--> statement-breakpoint
ALTER TABLE "steps" DROP CONSTRAINT "steps_value_is_object";--> statement-breakpoint
ALTER TABLE "step_type_versions" DROP CONSTRAINT "custom_step_type_versions_step_type_id_custom_step_types_id_fk";
--> statement-breakpoint
ALTER TABLE "step_types" DROP CONSTRAINT "custom_step_types_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "steps" DROP CONSTRAINT "steps_custom_step_type_version_id_fk";
--> statement-breakpoint
DROP INDEX "custom_step_types_user_id_idx";--> statement-breakpoint
DROP INDEX "steps_custom_step_type_version_id_idx";--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD COLUMN "has_answer" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD COLUMN "permissions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD COLUMN "sample_data" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "review_logs" ADD COLUMN "seed" integer;--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "rating" "review_rating";--> statement-breakpoint
ALTER TABLE "review_step_results" ADD COLUMN "score" double precision;--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_step_type_id_step_types_id_fk" FOREIGN KEY ("step_type_id") REFERENCES "public"."step_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_types" ADD CONSTRAINT "step_types_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_step_type_version_id_fk" FOREIGN KEY ("step_type_version_id") REFERENCES "public"."step_type_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "step_types_user_id_idx" ON "step_types" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "step_types_built_in_name_unique" ON "step_types" USING btree ("name") WHERE "step_types"."user_id" is null;--> statement-breakpoint
CREATE INDEX "steps_step_type_version_id_idx" ON "steps" USING btree ("step_type_version_id");--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_step_type_id_version_unique" UNIQUE("step_type_id","version");--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_version_positive" CHECK ("step_type_versions"."version" >= 1);--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_html_length" CHECK (length("step_type_versions"."html") <= 100000);--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_css_length" CHECK (length("step_type_versions"."css") <= 100000);--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_js_length" CHECK (length("step_type_versions"."js") <= 100000);--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_field_schema_is_object" CHECK (jsonb_typeof("step_type_versions"."field_schema") = 'object');--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_permissions_valid" CHECK ("step_type_versions"."permissions" <@ array['microphone']::text[]);--> statement-breakpoint
ALTER TABLE "step_type_versions" ADD CONSTRAINT "step_type_versions_sample_data_is_object" CHECK (jsonb_typeof("step_type_versions"."sample_data") = 'object');--> statement-breakpoint
ALTER TABLE "review_step_results" ADD CONSTRAINT "review_step_results_score_in_range" CHECK ("review_step_results"."score" between 0 and 1);--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_data_is_object" CHECK (jsonb_typeof("steps"."data") = 'object');