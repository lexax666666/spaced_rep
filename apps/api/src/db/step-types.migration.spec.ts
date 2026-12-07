import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { migrationsFolder } from '@repo/db';

// Migrations 0006 to 0009 turn every step into a step of a step type. This
// test runs them over rows written in the shape the tables had before, in a
// database of its own so the shared test database is left alone.
const DATABASE_NAME = 'step_types_migration_test';
const LAST_OLD_MIGRATION = 5;

const USER_ID = '00000000-0000-7000-8000-000000000001';
const DECK_ID = '00000000-0000-7000-8000-000000000002';
const CARD_ID = '00000000-0000-7000-8000-000000000003';
const CUSTOM_TYPE_ID = '00000000-0000-7000-8000-000000000004';
const CUSTOM_VERSION_ID = '00000000-0000-7000-8000-000000000005';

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

describe('step types migration (0006 to 0009)', () => {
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
      `INSERT INTO cards (id, user_id, deck_id) VALUES ($1, $2, $3)`,
      [CARD_ID, USER_ID, DECK_ID],
    );
    // A user's own type that shares its name with a built-in one.
    await client.query(
      `INSERT INTO custom_step_types (id, user_id, name) VALUES ($1, $2, 'Rich text')`,
      [CUSTOM_TYPE_ID, USER_ID],
    );
    await client.query(
      `INSERT INTO custom_step_type_versions (id, step_type_id, version, js)
       VALUES ($1, $2, 1, 'function render() {}')`,
      [CUSTOM_VERSION_ID, CUSTOM_TYPE_ID],
    );
    await client.query(
      `INSERT INTO steps (card_id, position, type, label, value, custom_step_type_version_id) VALUES
        ($1, 1, 'RICH_TEXT', 'Front', '{"text":"hello"}', NULL),
        ($1, 2, 'VIDEO', 'Clip', '{"url":"v.mp4"}', NULL),
        ($1, 3, 'AUDIO', 'Sound', '{"url":"a.mp3"}', NULL),
        ($1, 4, 'CHESS_POSITION', 'Board', '{"fen":"8/8"}', NULL),
        ($1, 5, 'ANIMATION', 'Motion', '{"url":"a.lottie"}', NULL),
        ($1, 6, 'CUSTOM', 'Say', '{"text":"bonjour"}', $2)`,
      [CARD_ID, CUSTOM_VERSION_ID],
    );
    await client.query(
      `INSERT INTO review_logs (card_id, user_id, rating, state, due_at, stability,
         difficulty, elapsed_days, last_elapsed_days, scheduled_days, learning_step, reviewed_at)
       VALUES ($1, $2, 'GOOD', 'NEW', now(), 0, 0, 0, 0, 0, 0, now())`,
      [CARD_ID, USER_ID],
    );
    await client.query(
      `INSERT INTO review_step_results (review_log_id, step_id, outcome)
       SELECT review_logs.id, steps.id, 'PASSED' FROM review_logs, steps`,
    );
    await client.query(
      `INSERT INTO card_templates (user_id, name, step_definitions) VALUES ($1, 'Mine', $2::jsonb)`,
      [
        USER_ID,
        JSON.stringify([
          { type: 'VIDEO', label: 'Watch', hint: 'kept' },
          {
            type: 'CUSTOM',
            label: 'Say',
            customStepTypeVersionId: CUSTOM_VERSION_ID,
          },
          'not an object',
          { label: 'no type' },
        ]),
      ],
    );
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
      journal.filter((entry) => entry.idx > LAST_OLD_MIGRATION),
    );
  });

  afterAll(async () => {
    await client?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DATABASE_NAME}`);
    await admin?.end();
  });

  it('should point every former built-in step at version 1 of its built-in type', async () => {
    const result = await client.query(
      `SELECT steps.label, steps.data, step_types.name, step_type_versions.version
       FROM steps
       JOIN step_type_versions ON step_type_versions.id = steps.step_type_version_id
       JOIN step_types ON step_types.id = step_type_versions.step_type_id
       WHERE step_types.user_id IS NULL
       ORDER BY steps.position`,
    );

    expect(result.rows).toEqual([
      {
        label: 'Front',
        data: { text: 'hello' },
        name: 'Rich text',
        version: 1,
      },
      { label: 'Clip', data: { url: 'v.mp4' }, name: 'Video', version: 1 },
      { label: 'Sound', data: { url: 'a.mp3' }, name: 'Audio', version: 1 },
      {
        label: 'Board',
        data: { fen: '8/8' },
        name: 'Chess position',
        version: 1,
      },
      {
        label: 'Motion',
        data: { url: 'a.lottie' },
        name: 'Animation',
        version: 1,
      },
    ]);
  });

  it('should leave a custom step on the version it already had', async () => {
    const result = await client.query<{ step_type_version_id: string }>(
      `SELECT step_type_version_id FROM steps WHERE label = 'Say'`,
    );

    expect(result.rows).toEqual([{ step_type_version_id: CUSTOM_VERSION_ID }]);
  });

  it('should keep the review history of the steps', async () => {
    const result = await client.query<{ results: string; rated: string }>(
      `SELECT count(*) AS results, count(rating) AS rated FROM review_step_results`,
    );

    expect(result.rows[0]).toEqual({ results: '6', rated: '0' });
  });

  it('should make the built-in templates name step type versions', async () => {
    const result = await client.query<{ definition: Record<string, unknown> }>(
      `SELECT definition
       FROM card_templates, jsonb_array_elements(step_definitions) AS definition
       WHERE card_templates.user_id IS NULL`,
    );
    const versions = await client.query<{ id: string }>(
      `SELECT step_type_versions.id FROM step_type_versions
       JOIN step_types ON step_types.id = step_type_versions.step_type_id
       WHERE step_types.user_id IS NULL`,
    );
    const builtInVersionIds = versions.rows.map((row) => row.id);

    expect(result.rows.length).toBeGreaterThan(0);
    for (const { definition } of result.rows) {
      expect(definition).not.toHaveProperty('type');
      expect(builtInVersionIds).toContain(definition.stepTypeVersionId);
    }
  });

  it("should convert a user's template in place, keeping what it cannot convert", async () => {
    const result = await client.query<{ step_definitions: unknown[] }>(
      `SELECT step_definitions FROM card_templates WHERE name = 'Mine'`,
    );
    const video = await client.query<{ id: string }>(
      `SELECT step_type_versions.id FROM step_type_versions
       JOIN step_types ON step_types.id = step_type_versions.step_type_id
       WHERE step_types.user_id IS NULL AND step_types.name = 'Video'`,
    );

    expect(result.rows[0].step_definitions).toEqual([
      { label: 'Watch', hint: 'kept', stepTypeVersionId: video.rows[0].id },
      { label: 'Say', stepTypeVersionId: CUSTOM_VERSION_ID },
      'not an object',
      { label: 'no type' },
    ]);
  });

  it('should leave nothing named after the old tables', async () => {
    const result = await client.query(
      `SELECT conname AS name FROM pg_constraint
         WHERE conname LIKE 'custom_step%' AND contype <> 'n'
       UNION ALL
       SELECT indexname FROM pg_indexes WHERE indexname LIKE 'custom_step%'
       UNION ALL
       SELECT tablename FROM pg_tables WHERE tablename LIKE 'custom_step%'`,
    );

    expect(result.rows).toEqual([]);
  });
});
