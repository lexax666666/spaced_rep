import { Module } from '@nestjs/common';
import { DatabaseModule } from '../db/database.module';
import { CardsDao } from './cards.dao';
import { DecksDao } from './decks.dao';
import { ReviewLogsDao } from './review-logs.dao';
import { UsersDao } from './users.dao';
import { StepsDao } from './steps.dao';
import { ReviewStepResultsDao } from './review-step-results.dao';
import { CardTemplatesDao } from './card-templates.dao';
import { StepTypesDao } from './step-types.dao';
import { IdempotencyKeysDao } from './idempotency-keys.dao';

@Module({
  imports: [DatabaseModule],
  providers: [
    CardsDao,
    DecksDao,
    ReviewLogsDao,
    UsersDao,
    StepsDao,
    ReviewStepResultsDao,
    CardTemplatesDao,
    StepTypesDao,
    IdempotencyKeysDao,
  ],
  exports: [
    CardsDao,
    DecksDao,
    ReviewLogsDao,
    UsersDao,
    StepsDao,
    ReviewStepResultsDao,
    CardTemplatesDao,
    StepTypesDao,
    IdempotencyKeysDao,
  ],
})
export class RepositoriesModule {}
