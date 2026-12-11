import { Inject, Injectable } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { InferSelectModel, and, eq } from 'drizzle-orm';
import { idempotencyKeys } from '@repo/db';
import { DRIZZLE_DB } from '../db/database.module';

export type IdempotencyKey = InferSelectModel<typeof idempotencyKeys>;

export interface InsertIdempotencyKeyInput {
  userId: string;
  key: string;
  requestHash: string;
  response: Record<string, unknown>;
}

/**
 * Saves that were sent with a key, so a retry can be answered with the first
 * result. A row is written inside the save's own transaction, so it exists
 * only if the save did.
 */
@Injectable()
export class IdempotencyKeysDao {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase) {}

  async find(userId: string, key: string): Promise<IdempotencyKey | null> {
    const [row] = await this.db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)))
      .limit(1);

    return row ?? null;
  }

  /**
   * Records a save under its key. Fails with a unique violation when this
   * user's key is already recorded; while another transaction is recording
   * the same key, it waits for that one to end first.
   */
  async insert(
    input: InsertIdempotencyKeyInput,
    tx?: NodePgDatabase,
  ): Promise<void> {
    const db = tx ?? this.db;
    await db.insert(idempotencyKeys).values(input);
  }
}
