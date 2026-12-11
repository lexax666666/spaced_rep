import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import { stepTypeVersions, users } from '@repo/db';
import { StepTypesService } from './step-types.service';
import { StepTypesDao } from '../repositories/step-types.dao';
import { DRIZZLE_DB } from '../db/database.module';
import {
  clearAllTables,
  getTestDatabase,
  insertStepTypeVersion,
} from '../test/test-helpers';

describe('StepTypesService', () => {
  let service: StepTypesService;
  let db: NodePgDatabase;
  let userId: string;
  let builtInVersionId: string;
  let othersVersionId: string;

  const stepTypeIdOf = async (versionId: string): Promise<string> => {
    const [version] = await db
      .select()
      .from(stepTypeVersions)
      .where(eq(stepTypeVersions.id, versionId));
    return version.stepTypeId;
  };

  beforeAll(() => {
    db = getTestDatabase();
  });

  beforeEach(async () => {
    await clearAllTables(db);
    const inserted = await db
      .insert(users)
      .values([{ email: 'me@example.com' }, { email: 'other@example.com' }])
      .returning();
    userId = inserted[0].id;
    builtInVersionId = await insertStepTypeVersion(db, {
      name: 'FLASH_CARD_GENERAL',
    });
    othersVersionId = await insertStepTypeVersion(db, {
      userId: inserted[1].id,
      name: 'Theirs',
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StepTypesService,
        StepTypesDao,
        { provide: DRIZZLE_DB, useValue: db },
      ],
    }).compile();
    service = module.get<StepTypesService>(StepTypesService);
  });

  describe('findVersion', () => {
    it('should return a version the user may use, with its code', async () => {
      const version = await service.findVersion(userId, builtInVersionId);

      expect(version.id).toBe(builtInVersionId);
      expect(version).toHaveProperty('js');
    });

    it("should throw NotFoundException for another user's version", async () => {
      await expect(
        service.findVersion(userId, othersVersionId),
      ).rejects.toThrow(new NotFoundException('Step type version not found'));
    });
  });

  describe('findOne', () => {
    it('should return a step type the user may use, with its versions', async () => {
      const stepTypeId = await stepTypeIdOf(builtInVersionId);

      const stepType = await service.findOne(userId, stepTypeId);

      expect(stepType.name).toBe('FLASH_CARD_GENERAL');
      expect(stepType.versions.map((version) => version.id)).toEqual([
        builtInVersionId,
      ]);
    });

    it("should throw NotFoundException for another user's step type", async () => {
      const stepTypeId = await stepTypeIdOf(othersVersionId);

      await expect(service.findOne(userId, stepTypeId)).rejects.toThrow(
        new NotFoundException('Step type not found'),
      );
    });
  });
});
