import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { migrationsFolder } from '@repo/db';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

/**
 * Vitest global setup: starts one Postgres container for the whole run, applies
 * every migration, and hands its URL to the test files (read in
 * test-database-url.ts). The returned function stops the container at the end.
 */
export default async function setupTestDatabase(
  project: TestProject,
): Promise<() => Promise<void>> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'ghcr.io/fboulnois/pg_uuidv7:1.7.0',
  )
    .withExposedPorts(5432)
    .start();

  const connectionString = container.getConnectionUri();

  const pool = new Pool({ connectionString });
  try {
    await migrate(drizzle(pool), { migrationsFolder });
  } catch (error) {
    // The teardown below is not registered yet, so stop the container here.
    await container.stop();
    throw error;
  } finally {
    await pool.end();
  }

  project.provide('testDatabaseUrl', connectionString);

  return async () => {
    await container.stop();
  };
}
