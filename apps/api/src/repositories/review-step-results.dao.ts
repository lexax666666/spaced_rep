import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE_DB } from '../db/database.module';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { InferSelectModel } from 'drizzle-orm';
import { reviewStepResults } from '@repo/db';

export type ReviewStepResult = InferSelectModel<typeof reviewStepResults>;
export type StepOutcome = ReviewStepResult['outcome'];

export interface ReviewStepResultInsert {
  reviewLogId: string;
  stepId: string;
  outcome: StepOutcome;
  // The rating the user chose for this step.
  rating: NonNullable<ReviewStepResult['rating']>;
  // What the step's code reported, if anything.
  score?: number | null;
  // The step's schedule as it was before this review.
  beforeLastReviewedAt: Date | null;
  beforeNextReviewAt: Date | null;
  beforeLastRating: ReviewStepResult['rating'];
  beforeFsrsStability: number;
  beforeFsrsDifficulty: number;
  beforeFsrsState: NonNullable<ReviewStepResult['beforeFsrsState']>;
  beforeFsrsStep: number;
  beforeFsrsLapses: number;
  beforeReviewCount: number;
}

@Injectable()
export class ReviewStepResultsDao {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase) {}

  async insertMany(
    rows: ReviewStepResultInsert[],
    tx?: NodePgDatabase,
  ): Promise<ReviewStepResult[]> {
    const db = tx ?? this.db;
    if (rows.length === 0) return [];

    return db.insert(reviewStepResults).values(rows).returning();
  }
}
