import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FsrsSchedulerService } from '../fsrs-scheduler/fsrs-scheduler.service';
import { CardsDao } from '../repositories/cards.dao';
import { DecksDao } from '../repositories/decks.dao';
import { ReviewLogsDao } from '../repositories/review-logs.dao';
import { Step, StepsDao, StepSchedule } from '../repositories/steps.dao';
import { ReviewStepResultsDao } from '../repositories/review-step-results.dao';
import {
  StepTypesDao,
  type UsableVersion,
} from '../repositories/step-types.dao';
import { DRIZZLE_DB } from '../db/database.module';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { InferSelectModel } from 'drizzle-orm';
import { Card as FsrsCard, Grade, Rating, State } from 'ts-fsrs';
import { cards } from '@repo/db';
import { parseWith } from '../common/validation';
import {
  REVIEW_RATINGS,
  ReviewCardDto,
  ReviewRating,
  reviewCardSchema,
} from './reviews.dto';

type DbCard = InferSelectModel<typeof cards>;
type FsrsState = Step['fsrsState'];

const DAY_MS = 24 * 60 * 60 * 1000;

const FSRS_GRADE: Record<ReviewRating, Grade> = {
  AGAIN: Rating.Again,
  HARD: Rating.Hard,
  GOOD: Rating.Good,
  EASY: Rating.Easy,
};

const FSRS_STATE: Record<FsrsState, State> = {
  NEW: State.New,
  LEARNING: State.Learning,
  REVIEW: State.Review,
  RELEARNING: State.Relearning,
};

const DB_STATE: Record<State, FsrsState> = {
  [State.New]: 'NEW',
  [State.Learning]: 'LEARNING',
  [State.Review]: 'REVIEW',
  [State.Relearning]: 'RELEARNING',
};

/** REVIEW_RATINGS runs from worst to best, so the lowest index is the lowest rating. */
const lowestRating = (ratings: ReviewRating[]): ReviewRating =>
  REVIEW_RATINGS[
    Math.min(...ratings.map((rating) => REVIEW_RATINGS.indexOf(rating)))
  ];

/** A step is due when it has never been reviewed or its date has come. */
const isDue = (step: Step, at: Date): boolean =>
  step.nextReviewAt === null || step.nextReviewAt.getTime() <= at.getTime();

/**
 * The card's date: the soonest of its steps' dates. Empty while any step has
 * never been reviewed, as it is for a card nobody has reviewed.
 */
const soonestDate = (cardSteps: Step[]): Date | null => {
  const dates = cardSteps.map((step) => step.nextReviewAt);
  if (dates.some((date) => date === null)) return null;
  return new Date(Math.min(...dates.map((date) => (date as Date).getTime())));
};

/** A step's schedule, as the columns a review result keeps it in. */
const scheduleBefore = (step: Step) => ({
  beforeLastReviewedAt: step.lastReviewedAt,
  beforeNextReviewAt: step.nextReviewAt,
  beforeLastRating: step.lastRating,
  beforeFsrsStability: step.fsrsStability,
  beforeFsrsDifficulty: step.fsrsDifficulty,
  beforeFsrsState: step.fsrsState,
  beforeFsrsStep: step.fsrsStep,
  beforeFsrsLapses: step.fsrsLapses,
  beforeReviewCount: step.reviewCount,
});

/** A step of a due card: what is needed to draw it, and whether to ask it. */
export interface DueStep {
  id: string;
  position: number;
  label: string;
  stepTypeVersionId: string;
  data: unknown;
  /**
   * 'ask': the step is due, so the user answers and rates it. 'note': it is
   * not due, so it is only shown, with its answer, beside the ones asked.
   */
  show: 'ask' | 'note';
}

export interface DueCard {
  id: string;
  deckId: string;
  steps: DueStep[];
}

export interface DueCards {
  deck: { id: string; name: string };
  cards: DueCard[];
  /** How many cards of the deck are due, which may be more than were returned. */
  total: number;
}

/** Due cards with the code that draws them: what the study view plays. */
export interface StudyCards extends DueCards {
  /** The step type versions the steps name, each once, with its code. */
  versions: UsableVersion[];
}

export interface ReviewResult {
  card: DbCard;
  /** Every step of the card, in order, with its schedule after the review. */
  steps: Step[];
}

@Injectable()
export class ReviewsService {
  constructor(
    private readonly fsrsScheduler: FsrsSchedulerService,
    private readonly cardsDao: CardsDao,
    private readonly decksDao: DecksDao,
    private readonly reviewLogsDao: ReviewLogsDao,
    private readonly stepsDao: StepsDao,
    private readonly reviewStepResultsDao: ReviewStepResultsDao,
    private readonly stepTypesDao: StepTypesDao,
    @Inject(DRIZZLE_DB) private readonly db: NodePgDatabase,
  ) {}

  /**
   * Records one review of a card: a rating for each step the user was asked.
   *
   * Each rated step is rescheduled on its own rating. A step that was not
   * rated keeps its schedule. The card's date becomes the soonest of its
   * steps' dates, and its result for this review is the lowest rating given.
   * Each step's result keeps the schedule the step had before the review.
   */
  async reviewCard(
    userId: string,
    deckId: string,
    cardId: string,
    dto: ReviewCardDto,
    reviewedAt: Date = new Date(),
  ): Promise<ReviewResult> {
    const { steps: ratings } = parseWith(reviewCardSchema, dto);

    const deck = await this.decksDao.getDeckForUser(userId, deckId);
    if (!deck) {
      throw new NotFoundException('Deck not found');
    }

    return this.db.transaction(async (tx) => {
      // Lock the card, so a concurrent edit or review of it waits until this
      // one is done. Its steps are read after the lock for the same reason.
      const dbCard = await this.cardsDao.getCardByIdForUpdate(
        deckId,
        cardId,
        tx,
      );
      if (!dbCard || dbCard.userId !== userId) {
        throw new NotFoundException('Card not found');
      }

      const cardSteps = await this.stepsDao.getStepsForCard(cardId, tx);
      const stepById = new Map(cardSteps.map((step) => [step.id, step]));

      // Check every rating before writing any, so a refused review changes nothing.
      const asked = ratings.map((rating) => {
        const step = stepById.get(rating.stepId);
        if (!step) {
          throw new BadRequestException(
            `Step ${rating.stepId} does not belong to this card`,
          );
        }
        // A step shown as a note cannot be rated. This also stops a review
        // that was sent twice from moving the step twice.
        if (!isDue(step, reviewedAt)) {
          throw new BadRequestException(`Step ${step.id} is not due yet`);
        }
        return { step, ...rating };
      });

      for (const { step, rating } of asked) {
        await this.stepsDao.updateStepSchedule(
          cardId,
          step.id,
          this.scheduleStep(
            step,
            rating,
            deck.fsrsRequestRetention,
            reviewedAt,
          ),
          tx,
        );
      }

      const stepsAfter = await this.stepsDao.getStepsForCard(cardId, tx);
      const cardRating = lowestRating(asked.map(({ rating }) => rating));

      const updatedCard = await this.cardsDao.updateCardScheduling(
        cardId,
        {
          lastReviewedAt: reviewedAt,
          nextReviewAt: soonestDate(stepsAfter),
          lastRating: cardRating,
          reviewCount: dbCard.reviewCount + 1,
        },
        tx,
      );

      const reviewLog = await this.reviewLogsDao.insert(
        { cardId, userId, rating: cardRating, reviewedAt },
        tx,
      );

      await this.reviewStepResultsDao.insertMany(
        asked.map(({ step, rating, score }) => ({
          reviewLogId: reviewLog.id,
          stepId: step.id,
          outcome: rating === 'AGAIN' ? 'FAILED' : 'PASSED',
          rating,
          score: score ?? null,
          // `step` was read before the write above, so it is the "before".
          ...scheduleBefore(step),
        })),
        tx,
      );

      return { card: updatedCard, steps: stepsAfter };
    });
  }

  /**
   * The cards of a deck with something to ask right now, each with all of its
   * steps in order. Due means due at this moment: there is no daily limit and
   * no day boundary.
   */
  async findDueCards(
    userId: string,
    deckId: string,
    limit: number,
    now: Date = new Date(),
  ): Promise<DueCards> {
    const deck = await this.decksDao.getDeckForUser(userId, deckId);
    if (!deck) {
      throw new NotFoundException('Deck not found');
    }

    const [dueCards, total] = await Promise.all([
      this.cardsDao.getDueCards(deckId, userId, now, limit),
      this.cardsDao.countDueCards(deckId, userId, now),
    ]);
    const allSteps = await this.stepsDao.getStepsForCards(
      dueCards.map((card) => card.id),
    );

    const cardsToAsk = dueCards
      .map((card) => ({
        id: card.id,
        deckId: card.deckId,
        // Steps arrive ordered by position, so each card's stay in order.
        steps: allSteps
          .filter((step) => step.cardId === card.id)
          .map((step) => ({
            id: step.id,
            position: step.position,
            label: step.label,
            stepTypeVersionId: step.stepTypeVersionId,
            data: step.data,
            show: isDue(step, now) ? ('ask' as const) : ('note' as const),
          })),
      }))
      // A card's date can run ahead of its steps, for one whose due step was
      // removed in an edit. With nothing to ask, it is not shown.
      .filter((card) => card.steps.some((step) => step.show === 'ask'));

    return { deck: { id: deck.id, name: deck.name }, cards: cardsToAsk, total };
  }

  /**
   * The due cards of a deck, as findDueCards gives them, with the code of
   * every step type version their steps are drawn by.
   */
  async findStudyCards(
    userId: string,
    deckId: string,
    limit: number,
    now: Date = new Date(),
  ): Promise<StudyCards> {
    const due = await this.findDueCards(userId, deckId, limit, now);
    const versionIds = new Set(
      due.cards.flatMap((card) =>
        card.steps.map((step) => step.stepTypeVersionId),
      ),
    );
    // Only versions this user may use: the built-in ones and their own.
    const versions = await this.stepTypesDao.getUsableVersions(userId, [
      ...versionIds,
    ]);
    return { ...due, versions };
  }

  /**
   * How many cards of each of the user's decks have something to ask right
   * now. A deck with none is not in the map.
   */
  countDueCardsByDeck(
    userId: string,
    now: Date = new Date(),
  ): Promise<Map<string, number>> {
    return this.cardsDao.countDueCardsByDeck(userId, now);
  }

  /** Asks FSRS where a step goes after this rating. */
  private scheduleStep(
    step: Step,
    rating: ReviewRating,
    requestRetention: number,
    reviewedAt: Date,
  ): StepSchedule {
    const { card } = this.fsrsScheduler.schedule(
      { requestRetention },
      this.toFsrsCard(step, reviewedAt),
      FSRS_GRADE[rating],
      reviewedAt,
    );

    return {
      lastReviewedAt: reviewedAt,
      nextReviewAt: card.due,
      lastRating: rating,
      fsrsStability: card.stability,
      fsrsDifficulty: card.difficulty,
      fsrsState: DB_STATE[card.state],
      fsrsStep: card.learning_steps,
      fsrsLapses: card.lapses,
      reviewCount: card.reps,
    };
  }

  /** A step's schedule in the shape FSRS works with. */
  private toFsrsCard(step: Step, reviewedAt: Date): FsrsCard {
    const elapsedDays = step.lastReviewedAt
      ? Math.floor(
          (reviewedAt.getTime() - step.lastReviewedAt.getTime()) / DAY_MS,
        )
      : 0;

    const scheduledDays =
      step.lastReviewedAt && step.nextReviewAt
        ? Math.floor(
            (step.nextReviewAt.getTime() - step.lastReviewedAt.getTime()) /
              DAY_MS,
          )
        : 0;

    return {
      due: step.nextReviewAt ?? reviewedAt,
      stability: step.fsrsStability,
      difficulty: step.fsrsDifficulty,
      elapsed_days: elapsedDays,
      scheduled_days: scheduledDays,
      reps: step.reviewCount,
      lapses: step.fsrsLapses,
      state: FSRS_STATE[step.fsrsState],
      last_review: step.lastReviewedAt ?? undefined,
      learning_steps: step.fsrsStep,
    };
  }
}
