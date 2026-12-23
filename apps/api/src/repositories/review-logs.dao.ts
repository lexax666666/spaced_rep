import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE_DB } from '../db/database.module';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { reviewLogs } from '@repo/db';

export interface ReviewLogInsert {
  cardId: string;
  userId: string;
  // The card's result: the lowest rating among the steps that were rated.
  rating: 'AGAIN' | 'HARD' | 'GOOD' | 'EASY';
  reviewedAt: Date;
}

@Injectable()
export class ReviewLogsDao {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase) {}

  async insert(reviewRow: ReviewLogInsert, tx?: NodePgDatabase) {
    const db = tx ?? this.db;
    const result = await db.insert(reviewLogs).values(reviewRow).returning();

    return result[0];
  }
}
