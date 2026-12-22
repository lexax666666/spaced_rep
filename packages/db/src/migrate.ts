/**
 * Apply pending migrations, then write the built-in step types' files into
 * the database. Run once per deploy, before any app starts:
 * pnpm --filter @repo/db migrate
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { readBuiltInStepTypes } from './built-in-step-types';
import { migrationsFolder } from './migrations-folder';
import {
  type SeededStepType,
  seedBuiltInStepTypes,
} from './seed-built-in-step-types';

const WHAT_HAPPENED: Record<SeededStepType['change'], string> = {
  created: 'created',
  updated: 'updated',
  unchanged: 'unchanged',
  skipped: 'skipped, the database holds a newer version than these files',
};

async function runMigrations(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set');
  }
  // Read first: files that are wrong stop the run before anything changes.
  const builtIns = readBuiltInStepTypes();

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder });
    process.stdout.write('migrations applied\n');

    // After the migrations: the seed writes into the tables they make.
    const seeded = await seedBuiltInStepTypes(db, builtIns);
    for (const { name, version, change } of seeded) {
      process.stdout.write(
        `built-in step type ${name} version ${version}: ${WHAT_HAPPENED[change]}\n`,
      );
    }
  } finally {
    await pool.end();
  }
}

runMigrations().catch((error: unknown) => {
  console.error('Migration failed:', error);
  process.exit(1);
});
