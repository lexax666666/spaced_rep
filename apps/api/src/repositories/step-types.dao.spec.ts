import { Test, TestingModule } from '@nestjs/testing';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import { stepTypes, stepTypeVersions, users } from '@repo/db';
import { StepTypesDao } from './step-types.dao';
import { DRIZZLE_DB } from '../db/database.module';
import { isUniqueViolation } from '../common/db-errors';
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
          permissions: ['microphone'],
          fieldSchema: { type: 'object' },
          sampleData: { text: 'Bonjour' },
        })
        .returning();

      const result = await dao.getStepTypesForUser(userId);

      expect(result[0].latestVersion).toEqual({
        id: second.id,
        version: 2,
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

  describe('getUsableVersions', () => {
    it("should return versions of built-in step types and of the user's own, each with its code and its type's name", async () => {
      await db
        .update(stepTypeVersions)
        .set({ html: '<p></p>', css: 'p {}', js: 'function render() {}' })
        .where(eq(stepTypeVersions.id, builtInVersionId));

      const result = await dao.getUsableVersions(userId, [
        builtInVersionId,
        ownVersionId,
      ]);

      const byName = new Map(
        result.map((usable) => [usable.stepTypeName, usable.version]),
      );
      expect([...byName.keys()].sort()).toEqual([
        'Chess move',
        'FLASH_CARD_GENERAL',
      ]);
      expect(byName.get('FLASH_CARD_GENERAL')).toMatchObject({
        id: builtInVersionId,
        version: 1,
        html: '<p></p>',
        css: 'p {}',
        js: 'function render() {}',
      });
      expect(byName.get('Chess move')?.id).toBe(ownVersionId);
    });

    it("should leave out another user's versions and unknown ids", async () => {
      const result = await dao.getUsableVersions(userId, [
        othersVersionId,
        MISSING_ID,
      ]);

      expect(result).toEqual([]);
    });

    it('should return an empty list when given no ids', async () => {
      expect(await dao.getUsableVersions(userId, [])).toEqual([]);
    });
  });

  describe('getUsableVersion', () => {
    it('should return a built-in version with its code', async () => {
      await db
        .update(stepTypeVersions)
        .set({ html: '<p></p>', css: 'p {}', js: 'function render() {}' })
        .where(eq(stepTypeVersions.id, builtInVersionId));

      const version = await dao.getUsableVersion(userId, builtInVersionId);

      expect(version).toMatchObject({
        id: builtInVersionId,
        version: 1,
        html: '<p></p>',
        css: 'p {}',
        js: 'function render() {}',
      });
    });

    it("should return a version of the user's own step type", async () => {
      const version = await dao.getUsableVersion(userId, ownVersionId);

      expect(version?.id).toBe(ownVersionId);
    });

    it("should not return another user's version", async () => {
      expect(await dao.getUsableVersion(userId, othersVersionId)).toBeNull();
    });

    it('should return null for an unknown id', async () => {
      expect(await dao.getUsableVersion(userId, MISSING_ID)).toBeNull();
    });
  });

  describe('getStepTypeWithVersions', () => {
    const stepTypeIdOf = async (versionId: string): Promise<string> => {
      const [version] = await db
        .select()
        .from(stepTypeVersions)
        .where(eq(stepTypeVersions.id, versionId));
      return version.stepTypeId;
    };

    it('should return the step type with a summary of each version, newest first', async () => {
      const stepTypeId = await stepTypeIdOf(ownVersionId);
      const [second] = await db
        .insert(stepTypeVersions)
        .values({ stepTypeId, version: 2, js: 'function render() {}' })
        .returning();

      const result = await dao.getStepTypeWithVersions(userId, stepTypeId);

      expect(result).toMatchObject({ id: stepTypeId, name: 'Chess move', userId });
      expect(result?.versions.map((version) => version.id)).toEqual([
        second.id,
        ownVersionId,
      ]);
      // A summary carries no code.
      expect(result?.versions[0]).toEqual({
        id: second.id,
        version: 2,
        permissions: [],
        fieldSchema: {},
        sampleData: {},
        createdAt: second.createdAt,
      });
    });

    it('should return a built-in step type', async () => {
      const stepTypeId = await stepTypeIdOf(builtInVersionId);

      const result = await dao.getStepTypeWithVersions(userId, stepTypeId);

      expect(result).toMatchObject({ name: 'FLASH_CARD_GENERAL', userId: null });
      expect(result?.versions).toHaveLength(1);
    });

    it("should not return another user's step type", async () => {
      const stepTypeId = await stepTypeIdOf(othersVersionId);

      expect(await dao.getStepTypeWithVersions(userId, stepTypeId)).toBeNull();
    });

    it('should return null for an unknown id', async () => {
      expect(await dao.getStepTypeWithVersions(userId, MISSING_ID)).toBeNull();
    });
  });

  describe('writing a step type', () => {
    const version = {
      html: '<p id="word"></p>',
      css: 'p { font-size: 2rem }',
      js: 'function render() {}',
      fieldSchema: { type: 'object' },
      sampleData: { word: 'hola' },
      permissions: [] as 'microphone'[],
    };

    it('should insert a step type and its first version, with the code', async () => {
      const stepType = await dao.insertStepType({
        userId,
        name: 'Typing',
        description: 'Type the word',
      });
      const first = await dao.insertVersion({
        stepTypeId: stepType.id,
        version: 1,
        ...version,
      });

      expect(stepType).toMatchObject({ userId, name: 'Typing', description: 'Type the word' });
      expect(await dao.getUsableVersion(userId, first.id)).toMatchObject({
        stepTypeId: stepType.id,
        version: 1,
        ...version,
      });
    });

    it('should use a name once per owner, whatever its capitals', async () => {
      await dao.insertStepType({ userId, name: 'Typing', description: '' });

      const again = await dao
        .insertStepType({ userId, name: 'TYPING', description: '' })
        .catch((error: unknown) => error);

      expect(isUniqueViolation(again)).toBe(true);
    });

    it("should let two users, and a user and a built-in type, share a name", async () => {
      await dao.insertStepType({ userId, name: 'Typing', description: '' });

      await dao.insertStepType({ userId: otherUserId, name: 'Typing', description: '' });
      await dao.insertStepType({ userId, name: 'FLASH_CARD_GENERAL', description: '' });

      expect(
        (await dao.findOwnedByName(userId, 'flash_card_general'))?.userId,
      ).toBe(userId);
    });

    it("should find the user's own step type by name, not a built-in or another user's", async () => {
      expect(await dao.findOwnedByName(userId, 'CHESS MOVE')).toMatchObject({
        name: 'Chess move',
        userId,
      });
      expect(await dao.findOwnedByName(userId, 'FLASH_CARD_GENERAL')).toBeNull();
      expect(await dao.findOwnedByName(userId, 'Theirs')).toBeNull();
    });

    it("should lock only the user's own step type, and number its versions", async () => {
      const [own] = await db
        .select()
        .from(stepTypeVersions)
        .where(eq(stepTypeVersions.id, ownVersionId));
      const [builtIn] = await db
        .select()
        .from(stepTypeVersions)
        .where(eq(stepTypeVersions.id, builtInVersionId));

      await db.transaction(async (tx) => {
        expect(
          (await dao.getOwnedStepTypeForUpdate(userId, own.stepTypeId, tx))?.name,
        ).toBe('Chess move');
        expect(
          await dao.getOwnedStepTypeForUpdate(userId, builtIn.stepTypeId, tx),
        ).toBeNull();
        expect(
          await dao.getOwnedStepTypeForUpdate(otherUserId, own.stepTypeId, tx),
        ).toBeNull();
        expect(await dao.getLatestVersionNumber(own.stepTypeId, tx)).toBe(1);
        await dao.insertVersion({ stepTypeId: own.stepTypeId, version: 2, ...version }, tx);
        expect(await dao.getLatestVersionNumber(own.stepTypeId, tx)).toBe(2);
      });
    });
  });
});
