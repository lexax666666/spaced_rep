-- The two built-in step types the app ships with, in place of the five that
-- 0008 created, and one built-in card template for each.
-- Written by hand: Drizzle does not generate data changes.

-- No card has been drawn yet: the five built-in types had no code, and there
-- is no app that shows a step. So the cards made so far are removed instead of
-- converted, with their steps and review history. Card templates go too,
-- because every one of them names the old types. Users, decks and a user's own
-- step types stay.
DELETE FROM "review_step_results";--> statement-breakpoint
DELETE FROM "review_logs";--> statement-breakpoint
DELETE FROM "steps";--> statement-breakpoint
DELETE FROM "cards";--> statement-breakpoint
DELETE FROM "card_templates";--> statement-breakpoint
-- Their versions go with them (step_type_versions cascades).
DELETE FROM "step_types" WHERE "user_id" IS NULL;--> statement-breakpoint

INSERT INTO "step_types" ("name") VALUES
	('FLASH_CARD_GENERAL'),
	('CHESS');--> statement-breakpoint

-- Version 1 has no code yet. A version may be edited in place when the change
-- does not break the steps that use it, so the code can be written into
-- version 1 when it exists; steps created before then need no move.
INSERT INTO "step_type_versions" ("step_type_id", "version")
SELECT "id", 1 FROM "step_types" WHERE "user_id" IS NULL;--> statement-breakpoint

-- A built-in template (no owner) per built-in step type: a card of one step.
INSERT INTO "card_templates" ("name", "step_definitions")
SELECT
	"template"."name",
	jsonb_build_array(
		jsonb_build_object(
			'stepTypeVersionId', "step_type_versions"."id",
			'label', "template"."label"
		)
	)
FROM (VALUES
	('Standard flashcard', 'FLASH_CARD_GENERAL', 'Flashcard'),
	('Chess', 'CHESS', 'Position')
) AS "template"("name", "step_type_name", "label")
JOIN "step_types"
	ON "step_types"."name" = "template"."step_type_name"
	AND "step_types"."user_id" IS NULL
JOIN "step_type_versions"
	ON "step_type_versions"."step_type_id" = "step_types"."id"
	AND "step_type_versions"."version" = 1;
