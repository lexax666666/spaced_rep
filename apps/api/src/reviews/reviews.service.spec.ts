import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { ReviewRating } from './reviews.dto';
import { FsrsSchedulerService } from '../fsrs-scheduler/fsrs-scheduler.service';
import { CardsDao } from '../repositories/cards.dao';
import { DecksDao } from '../repositories/decks.dao';
import { ReviewLogsDao } from '../repositories/review-logs.dao';
import { StepsDao } from '../repositories/steps.dao';
import { ReviewStepResultsDao } from '../repositories/review-step-results.dao';
import { StepTypesDao } from '../repositories/step-types.dao';
import { DRIZZLE_DB } from '../db/database.module';
import {
  getTestDatabase,
  clearAllTables,
  insertStepTypeVersion,
} from '../test/test-helpers';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  users,
  decks,
  cards,
  reviewLogs,
  reviewStepResults,
  steps,
} from '@repo/db';
import { asc, eq } from 'drizzle-orm';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const FIRST_REVIEW = new Date('2025-01-01T12:00:00Z');
const later = (ms: number) => new Date(FIRST_REVIEW.getTime() + ms);

describe('ReviewsService', () => {
  let service: ReviewsService;
  let db: NodePgDatabase;
  let testUserId: string;
  let testDeckId: string;
  let testCardId: string;

  const insertCard = async (
    values: Partial<typeof cards.$inferInsert> = {},
  ) => {
    const [card] = await db
      .insert(cards)
      .values({ userId: testUserId, deckId: testDeckId, ...values })
      .returning();
    return card;
  };

  const insertSteps = async (cardId: string, labels: string[]) => {
    const versionId = await insertStepTypeVersion(db, {
      name: `TYPE_${cardId}_${labels.join('_')}`,
    });
    return db
      .insert(steps)
      .values(
        labels.map((label, index) => ({
          cardId,
          position: index + 1,
          stepTypeVersionId: versionId,
          label,
          data: { text: label },
        })),
      )
      .returning();
  };

  const stepsOf = (cardId: string) =>
    db
      .select()
      .from(steps)
      .where(eq(steps.cardId, cardId))
      .orderBy(asc(steps.position));

  const cardById = async (cardId: string) => {
    const [card] = await db.select().from(cards).where(eq(cards.id, cardId));
    return card;
  };

  const rate = (
    step: { id: string },
    rating: ReviewRating,
    score?: number,
  ) => ({
    stepId: step.id,
    rating,
    ...(score === undefined ? {} : { score }),
  });

  const review = (
    ratings: ReturnType<typeof rate>[],
    reviewedAt: Date = FIRST_REVIEW,
    cardId: string = testCardId,
  ) =>
    service.reviewCard(
      testUserId,
      testDeckId,
      cardId,
      { steps: ratings },
      reviewedAt,
    );

  beforeAll(() => {
    db = getTestDatabase();
  });

  beforeEach(async () => {
    await clearAllTables(db);

    const [user] = await db
      .insert(users)
      .values({ email: 'test@example.com', name: 'Test User' })
      .returning();
    testUserId = user.id;

    const [deck] = await db
      .insert(decks)
      .values({
        userId: testUserId,
        name: 'Test Deck',
        newCardsPerDay: 20,
        reviewCardsPerDay: 100,
        fsrsRequestRetention: 0.9,
      })
      .returning();
    testDeckId = deck.id;

    testCardId = (await insertCard()).id;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReviewsService,
        FsrsSchedulerService,
        CardsDao,
        DecksDao,
        ReviewLogsDao,
        StepsDao,
        ReviewStepResultsDao,
        StepTypesDao,
        { provide: DRIZZLE_DB, useValue: db },
      ],
    }).compile();

    service = module.get<ReviewsService>(ReviewsService);
  });

  describe('reviewCard: the schedule of each step', () => {
    it('should give a rated step its own schedule', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      await review([rate(front, 'GOOD')]);

      const [step] = await stepsOf(testCardId);
      expect(step.lastReviewedAt).toEqual(FIRST_REVIEW);
      expect(step.lastRating).toBe('GOOD');
      expect(step.reviewCount).toBe(1);
      expect(step.fsrsStability).toBeGreaterThan(0);
      expect(step.fsrsDifficulty).toBeGreaterThan(0);
      expect(['LEARNING', 'REVIEW']).toContain(step.fsrsState);
      expect(step.nextReviewAt!.getTime()).toBeGreaterThan(
        FIRST_REVIEW.getTime(),
      );
    });

    it.each(['AGAIN', 'HARD', 'GOOD', 'EASY'] as const)(
      'should record the rating %s on the step',
      async (rating) => {
        const [front] = await insertSteps(testCardId, ['Front']);

        await review([rate(front, rating)]);

        const [step] = await stepsOf(testCardId);
        expect(step.lastRating).toBe(rating);
      },
    );

    it('should move each step by its own rating', async () => {
      const [yo, nosotros, ellos] = await insertSteps(testCardId, [
        'yo',
        'nosotros',
        'ellos',
      ]);

      await review([
        rate(yo, 'EASY'),
        rate(nosotros, 'GOOD'),
        rate(ellos, 'AGAIN'),
      ]);

      const [easy, good, again] = await stepsOf(testCardId);
      expect(again.nextReviewAt!.getTime()).toBeLessThan(
        good.nextReviewAt!.getTime(),
      );
      expect(good.nextReviewAt!.getTime()).toBeLessThan(
        easy.nextReviewAt!.getTime(),
      );
      expect([easy.lastRating, good.lastRating, again.lastRating]).toEqual([
        'EASY',
        'GOOD',
        'AGAIN',
      ]);
    });

    it('should change only the steps that were rated', async () => {
      const [yo, ellos] = await insertSteps(testCardId, ['yo', 'ellos']);
      await review([rate(yo, 'EASY'), rate(ellos, 'AGAIN')]);
      const [yoBefore] = await stepsOf(testCardId);

      // Only "ellos" is due ten minutes later.
      await review([rate(ellos, 'GOOD')], later(10 * MINUTE));

      const [yoAfter, ellosAfter] = await stepsOf(testCardId);
      expect(yoAfter).toEqual(yoBefore);
      expect(ellosAfter.reviewCount).toBe(2);
      expect(ellosAfter.lastRating).toBe('GOOD');
    });

    it('should count every review of a step', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      await review([rate(front, 'GOOD')]);
      await review([rate(front, 'GOOD')], later(DAY));
      await review([rate(front, 'GOOD')], later(30 * DAY));

      const [step] = await stepsOf(testCardId);
      expect(step.reviewCount).toBe(3);
      expect(step.lastReviewedAt).toEqual(later(30 * DAY));
    });

    it('should keep where a step is in its learning steps', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      // Good on a new step skips the 1 minute step and waits 10 minutes.
      await review([rate(front, 'GOOD')]);
      const [afterGood] = await stepsOf(testCardId);
      // Hard repeats the step it is on.
      await review([rate(front, 'HARD')], later(10 * MINUTE));
      const [afterHard] = await stepsOf(testCardId);
      // Again goes back to the first step.
      await review([rate(front, 'AGAIN')], later(20 * MINUTE));
      const [afterAgain] = await stepsOf(testCardId);

      expect([
        afterGood.fsrsStep,
        afterHard.fsrsStep,
        afterAgain.fsrsStep,
      ]).toEqual([1, 1, 0]);
      expect(afterAgain.fsrsState).toBe('LEARNING');
    });

    it('should move a step to REVIEW once it is known twice in a row', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      await review([rate(front, 'GOOD')]);
      await review([rate(front, 'GOOD')], later(10 * MINUTE));

      const [step] = await stepsOf(testCardId);
      expect(step.fsrsState).toBe('REVIEW');
      expect(step.fsrsStep).toBe(0);
      expect(step.nextReviewAt!.getTime()).toBeGreaterThanOrEqual(
        later(DAY).getTime(),
      );
    });

    it('should count a lapse when a learned step is forgotten', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      await review([rate(front, 'EASY')]);

      await review([rate(front, 'AGAIN')], later(60 * DAY));

      const [step] = await stepsOf(testCardId);
      expect(step.fsrsLapses).toBe(1);
      expect(step.fsrsState).toBe('RELEARNING');
    });

    it("should use the deck's target retention", async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      const [strictDeck] = await db
        .insert(decks)
        .values({
          userId: testUserId,
          name: 'Strict',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
          fsrsRequestRetention: 0.97,
        })
        .returning();
      const strictCard = await insertCard({ deckId: strictDeck.id });
      const [strictFront] = await insertSteps(strictCard.id, ['Strict front']);

      await review([rate(front, 'EASY')]);
      await service.reviewCard(
        testUserId,
        strictDeck.id,
        strictCard.id,
        { steps: [rate(strictFront, 'EASY')] },
        FIRST_REVIEW,
      );

      const [relaxed] = await stepsOf(testCardId);
      const [strict] = await stepsOf(strictCard.id);
      expect(strict.nextReviewAt!.getTime()).toBeLessThan(
        relaxed.nextReviewAt!.getTime(),
      );
    });
  });

  describe("reviewCard: the card's date and result", () => {
    it("should set the card's date to the soonest of its steps' dates", async () => {
      const [yo, ellos] = await insertSteps(testCardId, ['yo', 'ellos']);

      const result = await review([rate(yo, 'EASY'), rate(ellos, 'AGAIN')]);

      const [, again] = await stepsOf(testCardId);
      const card = await cardById(testCardId);
      expect(card.nextReviewAt).toEqual(again.nextReviewAt);
      expect(result.card.nextReviewAt).toEqual(again.nextReviewAt);
    });

    it("should leave the card's date empty while one of its steps has never been reviewed", async () => {
      const [yo] = await insertSteps(testCardId, ['yo', 'ellos']);

      await review([rate(yo, 'GOOD')]);

      const [, never] = await stepsOf(testCardId);
      const card = await cardById(testCardId);
      expect(never.nextReviewAt).toBeNull();
      expect(never.reviewCount).toBe(0);
      expect(card.nextReviewAt).toBeNull();
    });

    it("should record the lowest rating as the card's result", async () => {
      const [yo, nosotros, ellos] = await insertSteps(testCardId, [
        'yo',
        'nosotros',
        'ellos',
      ]);

      await review([
        rate(yo, 'EASY'),
        rate(nosotros, 'HARD'),
        rate(ellos, 'GOOD'),
      ]);

      const card = await cardById(testCardId);
      const [log] = await db.select().from(reviewLogs);
      expect(card.lastRating).toBe('HARD');
      expect(card.lastReviewedAt).toEqual(FIRST_REVIEW);
      expect(card.reviewCount).toBe(1);
      expect(log.rating).toBe('HARD');
    });

    it('should return the card with all of its steps, in order', async () => {
      const [yo] = await insertSteps(testCardId, ['yo', 'ellos']);

      const result = await review([rate(yo, 'GOOD')]);

      expect(result.card.id).toBe(testCardId);
      expect(result.steps.map((step) => step.label)).toEqual(['yo', 'ellos']);
      expect(result.steps[0].lastRating).toBe('GOOD');
      expect(result.steps[1].lastRating).toBeNull();
    });
  });

  describe('reviewCard: what is recorded', () => {
    it('should write one review log for the review', async () => {
      const [yo, ellos] = await insertSteps(testCardId, ['yo', 'ellos']);

      await review([rate(yo, 'GOOD'), rate(ellos, 'GOOD')]);

      const logs = await db.select().from(reviewLogs);
      expect(logs).toHaveLength(1);
      expect(logs[0].cardId).toBe(testCardId);
      expect(logs[0].userId).toBe(testUserId);
      expect(logs[0].reviewedAt).toEqual(FIRST_REVIEW);
    });

    it('should write one result for each rated step, with its rating and score', async () => {
      const [yo, nosotros, ellos] = await insertSteps(testCardId, [
        'yo',
        'nosotros',
        'ellos',
      ]);

      await review([rate(yo, 'GOOD', 1), rate(ellos, 'AGAIN', 0.25)]);

      const [log] = await db.select().from(reviewLogs);
      const results = await db.select().from(reviewStepResults);
      const byStepId = new Map(
        results.map((result) => [result.stepId, result]),
      );
      expect(results).toHaveLength(2);
      expect(results.every((result) => result.reviewLogId === log.id)).toBe(
        true,
      );
      expect(byStepId.get(yo.id)).toMatchObject({
        rating: 'GOOD',
        score: 1,
        outcome: 'PASSED',
      });
      expect(byStepId.get(ellos.id)).toMatchObject({
        rating: 'AGAIN',
        score: 0.25,
        outcome: 'FAILED',
      });
      expect(byStepId.has(nosotros.id)).toBe(false);
    });

    it("should leave the review log's old card schedule fields empty", async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      await review([rate(front, 'GOOD')]);

      const [log] = await db.select().from(reviewLogs);
      expect(log).toMatchObject({
        state: null,
        dueAt: null,
        stability: null,
        difficulty: null,
        elapsedDays: null,
        lastElapsedDays: null,
        scheduledDays: null,
        learningStep: null,
      });
    });

    it("should keep a new step's schedule from before its first review", async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      await review([rate(front, 'GOOD')]);

      const [result] = await db.select().from(reviewStepResults);
      expect(result).toMatchObject({
        beforeLastReviewedAt: null,
        beforeNextReviewAt: null,
        beforeLastRating: null,
        beforeFsrsStability: 0,
        beforeFsrsDifficulty: 0,
        beforeFsrsState: 'NEW',
        beforeFsrsStep: 0,
        beforeFsrsLapses: 0,
        beforeReviewCount: 0,
      });
    });

    it("should keep each step's schedule from before a later review", async () => {
      const [yo, ellos] = await insertSteps(testCardId, ['yo', 'ellos']);
      await review([rate(yo, 'EASY'), rate(ellos, 'AGAIN')]);
      const [, ellosBefore] = await stepsOf(testCardId);

      await review([rate(ellos, 'GOOD')], later(10 * MINUTE));

      const results = await db
        .select()
        .from(reviewStepResults)
        .where(eq(reviewStepResults.stepId, ellos.id))
        .orderBy(asc(reviewStepResults.id));
      expect(results).toHaveLength(2);
      // The second result holds exactly what the first review left on the step.
      expect(results[1]).toMatchObject({
        beforeLastReviewedAt: ellosBefore.lastReviewedAt,
        beforeNextReviewAt: ellosBefore.nextReviewAt,
        beforeLastRating: 'AGAIN',
        beforeFsrsStability: ellosBefore.fsrsStability,
        beforeFsrsDifficulty: ellosBefore.fsrsDifficulty,
        beforeFsrsState: ellosBefore.fsrsState,
        beforeFsrsStep: ellosBefore.fsrsStep,
        beforeFsrsLapses: ellosBefore.fsrsLapses,
        beforeReviewCount: 1,
      });
      expect(results[1].beforeFsrsStability).toBeGreaterThan(0);
    });

    it('should leave the score empty when the step reported none', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      await review([rate(front, 'HARD')]);

      const [result] = await db.select().from(reviewStepResults);
      expect(result.score).toBeNull();
      expect(result.outcome).toBe('PASSED');
    });
  });

  describe('reviewCard: what is refused', () => {
    it('should throw NotFoundException when the deck does not exist', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      await expect(
        service.reviewCard(
          testUserId,
          '00000000-0000-0000-0000-000000000000',
          testCardId,
          { steps: [rate(front, 'GOOD')] },
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it("should throw NotFoundException for another user's deck and card", async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      const [stranger] = await db
        .insert(users)
        .values({ email: 'other@example.com', name: 'Other User' })
        .returning();

      await expect(
        service.reviewCard(stranger.id, testDeckId, testCardId, {
          steps: [rate(front, 'GOOD')],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException when the card does not exist', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      await expect(
        review(
          [rate(front, 'GOOD')],
          FIRST_REVIEW,
          '00000000-0000-0000-0000-000000000000',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException when the card was deleted', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      await db
        .update(cards)
        .set({ deletedAt: new Date() })
        .where(eq(cards.id, testCardId));

      await expect(review([rate(front, 'GOOD')])).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw NotFoundException when the card is in another deck', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      const [otherDeck] = await db
        .insert(decks)
        .values({
          userId: testUserId,
          name: 'Other Deck',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
        })
        .returning();

      await expect(
        service.reviewCard(testUserId, otherDeck.id, testCardId, {
          steps: [rate(front, 'GOOD')],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should refuse ratings that are not in the right shape', async () => {
      await insertSteps(testCardId, ['Front']);

      await expect(
        service.reviewCard(testUserId, testDeckId, testCardId, {
          steps: [],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should refuse a step of another card, and write nothing', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      const otherCard = await insertCard();
      const [elsewhere] = await insertSteps(otherCard.id, ['Elsewhere']);

      await expect(
        review([rate(front, 'GOOD'), rate(elsewhere, 'GOOD')]),
      ).rejects.toThrow(
        new BadRequestException(
          `Step ${elsewhere.id} does not belong to this card`,
        ),
      );

      const [untouched] = await stepsOf(testCardId);
      expect(untouched.reviewCount).toBe(0);
      expect(await db.select().from(reviewLogs)).toHaveLength(0);
      expect(await db.select().from(reviewStepResults)).toHaveLength(0);
    });

    it('should refuse a step that is not due yet, and write nothing', async () => {
      const [yo, ellos] = await insertSteps(testCardId, ['yo', 'ellos']);
      await review([rate(yo, 'EASY'), rate(ellos, 'AGAIN')]);

      // Ten minutes on, "ellos" is due again and "yo" is not.
      await expect(
        review([rate(yo, 'GOOD'), rate(ellos, 'GOOD')], later(10 * MINUTE)),
      ).rejects.toThrow(
        new BadRequestException(`Step ${yo.id} is not due yet`),
      );

      const [, ellosAfter] = await stepsOf(testCardId);
      expect(ellosAfter.reviewCount).toBe(1);
      expect(await db.select().from(reviewLogs)).toHaveLength(1);
    });

    it('should save one review when the same one arrives twice at once', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      const outcomes = await Promise.allSettled([
        review([rate(front, 'GOOD')]),
        review([rate(front, 'GOOD')]),
      ]);

      expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(await db.select().from(reviewLogs)).toHaveLength(1);
      const [step] = await stepsOf(testCardId);
      expect(step.reviewCount).toBe(1);
    });
  });

  describe('findDueCards', () => {
    const dueAt = (at: Date, limit = 10) =>
      service.findDueCards(testUserId, testDeckId, limit, at);

    it('should ask every step of a card nobody has reviewed', async () => {
      await insertSteps(testCardId, ['yo', 'ellos']);

      const due = await dueAt(FIRST_REVIEW);

      expect(due.total).toBe(1);
      expect(due.deck).toEqual({ id: testDeckId, name: 'Test Deck' });
      expect(due.cards).toHaveLength(1);
      expect(due.cards[0].id).toBe(testCardId);
      expect(due.cards[0].steps.map((step) => [step.label, step.show])).toEqual(
        [
          ['yo', 'ask'],
          ['ellos', 'ask'],
        ],
      );
    });

    it('should ask the step that is due and show the others as notes', async () => {
      const [yo, nosotros, ellos] = await insertSteps(testCardId, [
        'yo',
        'nosotros',
        'ellos',
      ]);
      await review([
        rate(yo, 'EASY'),
        rate(nosotros, 'EASY'),
        rate(ellos, 'AGAIN'),
      ]);

      // Ten minutes on, only "ellos" has come back.
      const due = await dueAt(later(10 * MINUTE));

      expect(due.cards).toHaveLength(1);
      expect(due.cards[0].steps.map((step) => [step.label, step.show])).toEqual(
        [
          ['yo', 'note'],
          ['nosotros', 'note'],
          ['ellos', 'ask'],
        ],
      );
    });

    it('should return what a step needs to be drawn, and nothing about its owner', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);

      const due = await dueAt(FIRST_REVIEW);

      expect(due.cards[0]).toEqual({
        id: testCardId,
        deckId: testDeckId,
        steps: [
          {
            id: front.id,
            position: 1,
            label: 'Front',
            stepTypeVersionId: front.stepTypeVersionId,
            data: { text: 'Front' },
            show: 'ask',
          },
        ],
      });
    });

    it('should leave out a card with nothing due', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      await review([rate(front, 'EASY')]);

      const due = await dueAt(later(10 * MINUTE));

      expect(due.cards).toEqual([]);
      expect(due.total).toBe(0);
    });

    it('should leave out a card whose date has come but whose steps are all still ahead', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      await review([rate(front, 'EASY')]);
      // As after an edit that removed the step the card's date came from.
      await db
        .update(cards)
        .set({ nextReviewAt: FIRST_REVIEW })
        .where(eq(cards.id, testCardId));

      const due = await dueAt(later(10 * MINUTE));

      expect(due.cards).toEqual([]);
    });

    it('should bring a card back once its soonest step is due', async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      await review([rate(front, 'GOOD')]);

      expect((await dueAt(later(9 * MINUTE))).cards).toEqual([]);
      expect((await dueAt(later(10 * MINUTE))).cards).toHaveLength(1);
    });

    it('should return no more cards than asked for, and say how many are due', async () => {
      await insertSteps(testCardId, ['First']);
      const second = await insertCard();
      await insertSteps(second.id, ['Second']);
      const third = await insertCard();
      await insertSteps(third.id, ['Third']);

      const due = await dueAt(FIRST_REVIEW, 2);

      expect(due.cards).toHaveLength(2);
      expect(due.total).toBe(3);
    });

    it("should throw NotFoundException for a deck that is not the user's", async () => {
      const [stranger] = await db
        .insert(users)
        .values({ email: 'other@example.com', name: 'Other User' })
        .returning();

      await expect(
        service.findDueCards(stranger.id, testDeckId, 10),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.findDueCards(
          testUserId,
          '00000000-0000-0000-0000-000000000000',
          10,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('countDueCardsByDeck', () => {
    it("should count a deck's due cards, and stop counting a card once it is reviewed", async () => {
      const [front] = await insertSteps(testCardId, ['Front']);
      const second = await insertCard();
      await insertSteps(second.id, ['Second']);

      const before = await service.countDueCardsByDeck(
        testUserId,
        FIRST_REVIEW,
      );
      await review([rate(front, 'EASY')]);
      const after = await service.countDueCardsByDeck(
        testUserId,
        later(10 * MINUTE),
      );

      expect(before).toEqual(new Map([[testDeckId, 2]]));
      expect(after).toEqual(new Map([[testDeckId, 1]]));
    });
  });

  describe('findStudyCards', () => {
    it('should return the due cards with the code of each step type version, once', async () => {
      const cardSteps = await insertSteps(testCardId, ['yo', 'ellos']);
      const second = await insertCard();
      const [other] = await insertSteps(second.id, ['Other type']);

      const study = await service.findStudyCards(
        testUserId,
        testDeckId,
        10,
        FIRST_REVIEW,
      );

      expect(study.total).toBe(2);
      expect(study.cards).toHaveLength(2);
      expect(study.versions.map(({ version }) => version.id).sort()).toEqual(
        [cardSteps[0].stepTypeVersionId, other.stepTypeVersionId].sort(),
      );
      expect(study.versions[0].version).toHaveProperty('js');
      expect(study.versions[0].stepTypeName).toEqual(expect.any(String));
    });

    it('should return no code when nothing is due', async () => {
      const study = await service.findStudyCards(testUserId, testDeckId, 10);

      expect(study).toMatchObject({ cards: [], total: 1, versions: [] });
    });
  });
});
