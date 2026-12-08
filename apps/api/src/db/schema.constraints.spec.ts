import { getTestDatabase, clearAllTables } from '../test/test-helpers';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import {
  MAX_STEP_CODE_LENGTH,
  cards,
  decks,
  reviewLogs,
  reviewStepResults,
  stepTypeVersions,
  stepTypes,
  steps,
  users,
} from '@repo/db';

// Rules the database itself must enforce, whatever the application code does.
describe('schema constraints', () => {
  let db: NodePgDatabase;
  let userId: string;
  let cardId: string;
  let versionId: string;
  let stepTypeId: string;

  const stepAt = (position: number) => ({
    cardId,
    position,
    stepTypeVersionId: versionId,
    label: `Step ${position}`,
    data: {},
  });

  const insertReviewLog = async (seed?: number) => {
    const [log] = await db
      .insert(reviewLogs)
      .values({
        cardId,
        userId,
        rating: 'GOOD',
        state: 'NEW',
        dueAt: new Date(),
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        lastElapsedDays: 0,
        scheduledDays: 0,
        learningStep: 0,
        reviewedAt: new Date(),
        seed,
      })
      .returning();
    return log;
  };

  beforeAll(() => {
    db = getTestDatabase();
  });

  beforeEach(async () => {
    await clearAllTables(db);

    const [user] = await db
      .insert(users)
      .values({ email: 'test@example.com' })
      .returning();
    userId = user.id;

    const [deck] = await db
      .insert(decks)
      .values({
        userId,
        name: 'Deck',
        newCardsPerDay: 20,
        reviewCardsPerDay: 100,
      })
      .returning();

    const [card] = await db
      .insert(cards)
      .values({ userId, deckId: deck.id })
      .returning();
    cardId = card.id;

    const [stepType] = await db
      .insert(stepTypes)
      .values({ userId, name: 'Pronunciation recorder' })
      .returning();
    stepTypeId = stepType.id;

    const [version] = await db
      .insert(stepTypeVersions)
      .values({ stepTypeId, version: 1, html: '<button>Record</button>' })
      .returning();
    versionId = version.id;
  });

  describe('steps', () => {
    it('should accept a step that references a version', async () => {
      const [step] = await db.insert(steps).values(stepAt(1)).returning();

      expect(step.stepTypeVersionId).toBe(versionId);
    });

    it('should reject a step without a version', async () => {
      await expect(
        db
          .insert(steps)
          .values({ ...stepAt(1), stepTypeVersionId: null as never }),
      ).rejects.toThrow();
    });

    it('should reject a step whose version does not exist', async () => {
      await expect(
        db.insert(steps).values({
          ...stepAt(1),
          stepTypeVersionId: '00000000-0000-7000-8000-000000000000',
        }),
      ).rejects.toThrow();
    });

    it('should reject data that is not a JSON object', async () => {
      await expect(
        db.insert(steps).values({ ...stepAt(1), data: ['a'] }),
      ).rejects.toThrow();
    });

    it('should reject a position below 1', async () => {
      await expect(db.insert(steps).values(stepAt(0))).rejects.toThrow();
    });

    it('should reject two steps of one card at the same position', async () => {
      await expect(
        db.insert(steps).values([stepAt(1), stepAt(1)]),
      ).rejects.toThrow();
    });

    it('should be deleted together with their card', async () => {
      await db.insert(steps).values(stepAt(1));

      await db.delete(cards).where(eq(cards.id, cardId));

      expect(await db.select().from(steps)).toEqual([]);
    });
  });

  describe('step type versions', () => {
    const insertStep = () => db.insert(steps).values(stepAt(1));

    it('should not be deletable while a step uses them', async () => {
      await insertStep();

      await expect(
        db.delete(stepTypeVersions).where(eq(stepTypeVersions.id, versionId)),
      ).rejects.toThrow();
    });

    it('should block deleting their step type while a step uses them', async () => {
      await insertStep();

      await expect(
        db.delete(stepTypes).where(eq(stepTypes.id, stepTypeId)),
      ).rejects.toThrow();
    });

    it('should be deleted with their step type when unused', async () => {
      await db.delete(stepTypes).where(eq(stepTypes.id, stepTypeId));

      expect(await db.select().from(stepTypeVersions)).toEqual([]);
    });

    it('should reject a repeated version number for one step type', async () => {
      await expect(
        db.insert(stepTypeVersions).values({ stepTypeId, version: 1 }),
      ).rejects.toThrow();
    });

    it('should reject code longer than the cap', async () => {
      await expect(
        db.insert(stepTypeVersions).values({
          stepTypeId,
          version: 2,
          js: 'x'.repeat(MAX_STEP_CODE_LENGTH + 1),
        }),
      ).rejects.toThrow();
    });

    it('should default to having an answer and asking for no permissions', async () => {
      const [version] = await db
        .insert(stepTypeVersions)
        .values({ stepTypeId, version: 2 })
        .returning();

      expect(version.hasAnswer).toBe(true);
      expect(version.permissions).toEqual([]);
      expect(version.sampleData).toEqual({});
    });

    it('should accept a known permission', async () => {
      const [version] = await db
        .insert(stepTypeVersions)
        .values({ stepTypeId, version: 2, permissions: ['microphone'] })
        .returning();

      expect(version.permissions).toEqual(['microphone']);
    });

    it('should reject an unknown permission', async () => {
      await expect(
        db.insert(stepTypeVersions).values({
          stepTypeId,
          version: 2,
          permissions: ['microphone', 'camera' as never],
        }),
      ).rejects.toThrow();
    });

    it('should reject sample data that is not a JSON object', async () => {
      await expect(
        db
          .insert(stepTypeVersions)
          .values({ stepTypeId, version: 2, sampleData: [] }),
      ).rejects.toThrow();
    });

    it('should reject a field schema that is not a JSON object', async () => {
      await expect(
        db
          .insert(stepTypeVersions)
          .values({ stepTypeId, version: 2, fieldSchema: [] }),
      ).rejects.toThrow();
    });
  });

  describe('step types', () => {
    it('should accept a built-in step type, which has no owner', async () => {
      const [builtIn] = await db
        .insert(stepTypes)
        .values({ name: 'FLASH_CARD_GENERAL' })
        .returning();

      expect(builtIn.userId).toBeNull();
    });

    it('should reject two built-in step types with one name', async () => {
      await db.insert(stepTypes).values({ name: 'FLASH_CARD_GENERAL' });

      await expect(
        db.insert(stepTypes).values({ name: 'FLASH_CARD_GENERAL' }),
      ).rejects.toThrow();
    });

    it('should let a user name a step type like a built-in one', async () => {
      await db.insert(stepTypes).values({ name: 'FLASH_CARD_GENERAL' });

      const [own] = await db
        .insert(stepTypes)
        .values({ userId, name: 'FLASH_CARD_GENERAL' })
        .returning();

      expect(own.userId).toBe(userId);
    });
  });

  describe('review step results', () => {
    const insertStepAndLog = async () => {
      const [step] = await db.insert(steps).values(stepAt(1)).returning();
      const log = await insertReviewLog();
      return { reviewLogId: log.id, stepId: step.id };
    };

    it('should be deleted together with their step', async () => {
      const ids = await insertStepAndLog();
      await db.insert(reviewStepResults).values({ ...ids, outcome: 'SKIPPED' });

      await db.delete(steps).where(eq(steps.id, ids.stepId));

      expect(await db.select().from(reviewStepResults)).toEqual([]);
    });

    it('should have no rating and no score unless given', async () => {
      const ids = await insertStepAndLog();

      const [result] = await db
        .insert(reviewStepResults)
        .values({ ...ids, outcome: 'SKIPPED' })
        .returning();

      expect(result.rating).toBeNull();
      expect(result.score).toBeNull();
    });

    it('should store the rating and the score of a step', async () => {
      const ids = await insertStepAndLog();

      const [result] = await db
        .insert(reviewStepResults)
        .values({ ...ids, outcome: 'PASSED', rating: 'HARD', score: 0.75 })
        .returning();

      expect(result.rating).toBe('HARD');
      expect(result.score).toBe(0.75);
    });

    it.each([-0.1, 1.1])('should reject a score of %s', async (score) => {
      const ids = await insertStepAndLog();

      await expect(
        db
          .insert(reviewStepResults)
          .values({ ...ids, outcome: 'PASSED', rating: 'GOOD', score }),
      ).rejects.toThrow();
    });
  });

  describe('review logs', () => {
    it('should store the seed of a review', async () => {
      expect((await insertReviewLog(42)).seed).toBe(42);
    });

    it('should have no seed unless given', async () => {
      expect((await insertReviewLog()).seed).toBeNull();
    });
  });
});
