-- Built-in step types, and every existing step pointed at one.
-- Written by hand: Drizzle does not generate data changes.

-- 0006 renamed the tables; their primary keys kept the old names.
ALTER TABLE "step_types" RENAME CONSTRAINT "custom_step_types_pkey" TO "step_types_pkey";--> statement-breakpoint
ALTER TABLE "step_type_versions" RENAME CONSTRAINT "custom_step_type_versions_pkey" TO "step_type_versions_pkey";--> statement-breakpoint

-- One built-in type (no owner) for each kind of step that existed as a value
-- of steps.type. Each gets a version 1 with no code: nothing drew these steps
-- before either.
-- FOLLOW-UP: versions are never edited, so the code for these types has to
-- arrive as a version 2. The migration that adds it must also move the steps
-- and card templates below from version 1 to version 2, or they stay on a
-- version that draws nothing.
INSERT INTO "step_types" ("name") VALUES
	('Rich text'),
	('Video'),
	('Audio'),
	('Chess position'),
	('Animation');--> statement-breakpoint

INSERT INTO "step_type_versions" ("step_type_id", "version")
SELECT "id", 1 FROM "step_types" WHERE "user_id" IS NULL;--> statement-breakpoint

-- Steps of a built-in kind now point at that kind's version 1. CUSTOM steps
-- already point at a version and are left alone.
UPDATE "steps" SET "step_type_version_id" = "step_type_versions"."id"
FROM "step_types"
JOIN "step_type_versions" ON "step_type_versions"."step_type_id" = "step_types"."id"
WHERE "step_types"."user_id" IS NULL
	AND "step_type_versions"."version" = 1
	AND "steps"."step_type_version_id" IS NULL
	AND "step_types"."name" = CASE "steps"."type"
		WHEN 'RICH_TEXT' THEN 'Rich text'
		WHEN 'VIDEO' THEN 'Video'
		WHEN 'AUDIO' THEN 'Audio'
		WHEN 'CHESS_POSITION' THEN 'Chess position'
		WHEN 'ANIMATION' THEN 'Animation'
	END;--> statement-breakpoint

-- Card templates name each step's kind in step_definitions. Swap "type" for the
-- matching "stepTypeVersionId", keeping the order and every other property.
-- A CUSTOM definition already names its version, under the old key. A
-- definition that fits neither case is kept as it is.
UPDATE "card_templates" SET "step_definitions" = (
	SELECT coalesce(
		jsonb_agg(
			CASE
				WHEN "built_in"."version_id" IS NOT NULL THEN
					("definition"."value" - 'type')
						|| jsonb_build_object('stepTypeVersionId', "built_in"."version_id")
				WHEN "definition"."value" ->> 'type' = 'CUSTOM'
					AND "definition"."value" ? 'customStepTypeVersionId' THEN
					("definition"."value" - 'type' - 'customStepTypeVersionId')
						|| jsonb_build_object(
							'stepTypeVersionId',
							"definition"."value" -> 'customStepTypeVersionId'
						)
				ELSE "definition"."value"
			END
			ORDER BY "definition"."position"
		),
		'[]'::jsonb
	)
	FROM jsonb_array_elements("card_templates"."step_definitions")
		WITH ORDINALITY AS "definition"("value", "position")
	LEFT JOIN (
		SELECT "step_types"."name", "step_type_versions"."id" AS "version_id"
		FROM "step_types"
		JOIN "step_type_versions" ON "step_type_versions"."step_type_id" = "step_types"."id"
		WHERE "step_types"."user_id" IS NULL AND "step_type_versions"."version" = 1
	) AS "built_in" ON "built_in"."name" = CASE "definition"."value" ->> 'type'
		WHEN 'RICH_TEXT' THEN 'Rich text'
		WHEN 'VIDEO' THEN 'Video'
		WHEN 'AUDIO' THEN 'Audio'
		WHEN 'CHESS_POSITION' THEN 'Chess position'
		WHEN 'ANIMATION' THEN 'Animation'
	END
);
