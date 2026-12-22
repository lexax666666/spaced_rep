import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { migrationsFolder } from '@repo/db';

// Migration 0015 gives every step its own schedule fields and 0016 copies
// each card's schedule into its steps. This test runs them over rows written
// in the shape the tables had before, in a database of its own so the shared
// test database is left alone.
const DATABASE_NAME = 'step_schedule_migration_test';
const LAST_OLD_MIGRATION = 14;
const LAST_SCHEDULE_MIGRATION = 16;

const USER_ID = '00000000-0000-7000-8000-000000000001';
const DECK_ID = '00000000-0000-7000-8000-000000000002';
const STEP_TYPE_ID = '00000000-0000-7000-8000-000000000003';
const VERSION_ID = '00000000-0000-7000-8000-000000000004';
const REVIEWED_CARD_ID = '00000000-0000-7000-8000-000000000005';
const NEW_CARD_ID = '00000000-0000-7000-8000-000000000006';
const DELETED_CARD_ID = '00000000-0000-7000-8000-000000000007';

const LAST_REVIEWED_AT = '2026-12-01T10:00:00.000Z';
const NEXT_REVIEW_AT = '2026-12-09T10:00:00.000Z';

const SCHEDULE_COLUMNS = `last_reviewed_at, next_review_at, last_rating, fsrs_stability,
  fsrs_difficulty, fsrs_state, fsrs_step, fsrs_lapses, review_count`;

interface JournalEntry {
  idx: number;
  tag: string;
}

const readJournal = (): JournalEntry[] =>
  (
    JSON.parse(
      fs.readFileSync(
        path.join(migrationsFolder, 'meta', '_journal.json'),
        'utf8',
      ),
    ) as { entries: JournalEntry[] }
  ).entries;

describe('step schedule migrations', () => {
  let admin: Client;
  let client: Client;

  const applyMigrations = async (entries: JournalEntry[]) => {
    for (const entry of entries) {
      const file = path.join(migrationsFolder, `${entry.tag}.sql`);
      const statements = fs
        .readFileSync(file, 'utf8')
        .split('--> statement-breakpoint');
      for (const statement of statements) {
        if (statement.trim()) await client.query(statement);
      }
    }
  };

  const insertSteps = (cardId: string, labels: string[]) =>
    client.query(
      `INSERT INTO steps (card_id, position, step_type_version_id, label, data)
       SELECT $1, position, $2, label, '{}'::jsonb
       FROM unnest($3::text[]) WITH ORDINALITY AS step(label, position)`,
      [cardId, VERSION_ID, labels],
    );

  const seedOldShapeRows = async () => {
    await client.query(
      `INSERT INTO users (id, email) VALUES ($1, 'old@example.com')`,
      [USER_ID],
    );
    await client.query(
      `INSERT INTO decks (id, user_id, name, new_cards_per_day, review_cards_per_day)
       VALUES ($1, $2, 'Deck', 20, 100)`,
      [DECK_ID, USER_ID],
    );
    await client.query(
      `INSERT INTO step_types (id, name) VALUES ($1, 'MIGRATION_TEST')`,
      [STEP_TYPE_ID],
    );
    await client.query(
      `INSERT INTO step_type_versions (id, step_type_id, version) VALUES ($1, $2, 1)`,
      [VERSION_ID, STEP_TYPE_ID],
    );

    // A card that has been reviewed, with three steps.
    await client.query(
      `INSERT INTO cards (id, user_id, deck_id, ${SCHEDULE_COLUMNS})
       VALUES ($1, $2, $3, $4, $5, 'GOOD', 12.5, 4.25, 'REVIEW', 2, 1, 7)`,
      [REVIEWED_CARD_ID, USER_ID, DECK_ID, LAST_REVIEWED_AT, NEXT_REVIEW_AT],
    );
    await insertSteps(REVIEWED_CARD_ID, ['yo', 'nosotros', 'ellos']);

    // A card nobody has reviewed yet.
    await client.query(
      `INSERT INTO cards (id, user_id, deck_id) VALUES ($1, $2, $3)`,
      [NEW_CARD_ID, USER_ID, DECK_ID],
    );
    await insertSteps(NEW_CARD_ID, ['front']);

    // A reviewed card in the bin: it can be restored, so its steps follow too.
    await client.query(
      `INSERT INTO cards (id, user_id, deck_id, deleted_at, ${SCHEDULE_COLUMNS})
       VALUES ($1, $2, $3, now(), $4, $5, 'HARD', 3, 6, 'LEARNING', 1, 0, 2)`,
      [DELETED_CARD_ID, USER_ID, DECK_ID, LAST_REVIEWED_AT, NEXT_REVIEW_AT],
    );
    await insertSteps(DELETED_CARD_ID, ['binned']);
  };

  const scheduleOfSteps = async (cardId: string) => {
    const result = await client.query<Record<string, unknown>>(
      `SELECT label, ${SCHEDULE_COLUMNS} FROM steps WHERE card_id = $1 ORDER BY position`,
      [cardId],
    );
    return result.rows;
  };

  beforeAll(async () => {
    const baseUrl = process.env.TEST_DATABASE_URL;
    if (!baseUrl) throw new Error('TEST_DATABASE_URL is not set');

    admin = new Client({ connectionString: baseUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${DATABASE_NAME}`);
    await admin.query(`CREATE DATABASE ${DATABASE_NAME}`);

    const url = new URL(baseUrl);
    url.pathname = `/${DATABASE_NAME}`;
    client = new Client({ connectionString: url.toString() });
    await client.connect();

    const journal = readJournal();
    await applyMigrations(
      journal.filter((entry) => entry.idx <= LAST_OLD_MIGRATION),
    );
    await seedOldShapeRows();
    await applyMigrations(
      journal.filter(
        (entry) =>
          entry.idx > LAST_OLD_MIGRATION &&
          entry.idx <= LAST_SCHEDULE_MIGRATION,
      ),
    );
  });

  afterAll(async () => {
    await client?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DATABASE_NAME}`);
    await admin?.end();
  });

  it("should give every step of a reviewed card that card's schedule", async () => {
    const copied = {
      last_reviewed_at: new Date(LAST_REVIEWED_AT),
      next_review_at: new Date(NEXT_REVIEW_AT),
      last_rating: 'GOOD',
      fsrs_stability: 12.5,
      fsrs_difficulty: 4.25,
      fsrs_state: 'REVIEW',
      fsrs_step: 2,
      fsrs_lapses: 1,
      review_count: 7,
    };

    expect(await scheduleOfSteps(REVIEWED_CARD_ID)).toEqual([
      { label: 'yo', ...copied },
      { label: 'nosotros', ...copied },
      { label: 'ellos', ...copied },
    ]);
  });

  it('should leave the step of a card that was never reviewed as new', async () => {
    expect(await scheduleOfSteps(NEW_CARD_ID)).toEqual([
      {
        label: 'front',
        last_reviewed_at: null,
        next_review_at: null,
        last_rating: null,
        fsrs_stability: 0,
        fsrs_difficulty: 0,
        fsrs_state: 'NEW',
        fsrs_step: 0,
        fsrs_lapses: 0,
        review_count: 0,
      },
    ]);
  });

  it('should copy the schedule of a card in the bin too', async () => {
    expect(await scheduleOfSteps(DELETED_CARD_ID)).toEqual([
      {
        label: 'binned',
        last_reviewed_at: new Date(LAST_REVIEWED_AT),
        next_review_at: new Date(NEXT_REVIEW_AT),
        last_rating: 'HARD',
        fsrs_stability: 3,
        fsrs_difficulty: 6,
        fsrs_state: 'LEARNING',
        fsrs_step: 1,
        fsrs_lapses: 0,
        review_count: 2,
      },
    ]);
  });

  it("should leave the card's own schedule as it was", async () => {
    const result = await client.query(
      `SELECT ${SCHEDULE_COLUMNS} FROM cards WHERE id = $1`,
      [REVIEWED_CARD_ID],
    );

    expect(result.rows).toEqual([
      {
        last_reviewed_at: new Date(LAST_REVIEWED_AT),
        next_review_at: new Date(NEXT_REVIEW_AT),
        last_rating: 'GOOD',
        fsrs_stability: 12.5,
        fsrs_difficulty: 4.25,
        fsrs_state: 'REVIEW',
        fsrs_step: 2,
        fsrs_lapses: 1,
        review_count: 7,
      },
    ]);
  });
});
