import { Test, TestingModule } from '@nestjs/testing';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import { stepTypes, stepTypeVersions, users } from '@repo/db';
import { StepTypesDao } from './step-types.dao';
import { DRIZZLE_DB } from '../db/database.module';
import {
  clearAllTables,
  getTestDatabase,
  insertStepTypeVersion,
} from '../test/test-helpers';

const MISSING_ID = '00000000-0000-7000-8000-000000000000';

describe('StepTypesDao', () => {
  let dao: StepTypesDao;
  let db: NodePgDatabase;
  let userId: string;
  let otherUserId: string;
  let builtInVersionId: string;
  let ownVersionId: string;
  let othersVersionId: string;

  beforeAll(() => {
    db = getTestDatabase();
  });

  beforeEach(async () => {
    await clearAllTables(db);

    const insertedUsers = await db
      .insert(users)
      .values([{ email: 'me@example.com' }, { email: 'other@example.com' }])
      .returning();
    userId = insertedUsers[0].id;
    otherUserId = insertedUsers[1].id;

    builtInVersionId = await insertStepTypeVersion(db, {
      name: 'FLASH_CARD_GENERAL',
    });
    ownVersionId = await insertStepTypeVersion(db, {
      userId,
      name: 'Chess move',
    });
    othersVersionId = await insertStepTypeVersion(db, {
      userId: otherUserId,
      name: 'Theirs',
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [StepTypesDao, { provide: DRIZZLE_DB, useValue: db }],
    }).compile();

    dao = module.get<StepTypesDao>(StepTypesDao);
  });

  describe('getStepTypesForUser', () => {
    it("should return built-in step types and the user's own, by name", async () => {
      const result = await dao.getStepTypesForUser(userId);

      expect(result.map((stepType) => stepType.name)).toEqual([
        'Chess move',
        'FLASH_CARD_GENERAL',
      ]);
      expect(result.map((stepType) => stepType.userId)).toEqual([userId, null]);
    });

    it('should attach the highest version of each step type', async () => {
      const [own] = await db
        .select()
        .from(stepTypeVersions)
        .where(eq(stepTypeVersions.id, ownVersionId));
      const [second] = await db
        .insert(stepTypeVersions)
        .values({
          stepTypeId: own.stepTypeId,
          version: 2,
          hasAnswer: false,
          permissions: ['microphone'],
          fieldSchema: { type: 'object' },
          sampleData: { text: 'Bonjour' },
        })
        .returning();

      const result = await dao.getStepTypesForUser(userId);

      expect(result[0].latestVersion).toEqual({
        id: second.id,
        version: 2,
        hasAnswer: false,
        permissions: ['microphone'],
        fieldSchema: { type: 'object' },
        sampleData: { text: 'Bonjour' },
        createdAt: second.createdAt,
      });
      expect(result[1].latestVersion.id).toBe(builtInVersionId);
    });

    it("should list a user's step type named like a built-in one beside it", async () => {
      await insertStepTypeVersion(db, { userId, name: 'FLASH_CARD_GENERAL' });

      const result = await dao.getStepTypesForUser(userId);

      expect(
        result
          .filter((stepType) => stepType.name === 'FLASH_CARD_GENERAL')
          .map((stepType) => stepType.userId)
          .sort(),
      ).toEqual([null, userId].sort());
    });

    it('should leave out a step type that has no version', async () => {
      await db.insert(stepTypes).values({ userId, name: 'Empty' });

      const result = await dao.getStepTypesForUser(userId);

      expect(result.map((stepType) => stepType.name)).not.toContain('Empty');
    });
  });

  describe('findUsableVersionIds', () => {
    it("should return versions of built-in step types and of the user's own", async () => {
      const result = await dao.findUsableVersionIds(userId, [
        builtInVersionId,
        ownVersionId,
      ]);

      expect([...result].sort()).toEqual(
        [builtInVersionId, ownVersionId].sort(),
      );
    });

    it("should leave out another user's versions and unknown ids", async () => {
      const result = await dao.findUsableVersionIds(userId, [
        othersVersionId,
        MISSING_ID,
      ]);

      expect(result).toEqual([]);
    });

    it('should return an empty list when given no ids', async () => {
      expect(await dao.findUsableVersionIds(userId, [])).toEqual([]);
    });
  });
});
