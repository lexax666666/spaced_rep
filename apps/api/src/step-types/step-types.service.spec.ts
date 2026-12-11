import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import {
  MAX_STEP_CODE_LENGTH,
  stepTypeVersions,
  stepTypes,
  users,
} from '@repo/db';
import { StepTypesService } from './step-types.service';
import {
  MAX_STEP_TYPES_PER_USER,
  MAX_STEP_TYPE_JSON_LENGTH,
  MAX_VERSIONS_PER_STEP_TYPE,
} from './step-types.dto';
import { StepTypesDao } from '../repositories/step-types.dao';
import { DRIZZLE_DB } from '../db/database.module';
import {
  clearAllTables,
  getTestDatabase,
  insertStepTypeVersion,
} from '../test/test-helpers';

describe('StepTypesService', () => {
  let service: StepTypesService;
  let dao: StepTypesDao;
  let db: NodePgDatabase;
  let userId: string;
  let otherUserId: string;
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
    otherUserId = inserted[1].id;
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
    dao = module.get<StepTypesDao>(StepTypesDao);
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

  const typing = {
    name: 'Typing',
    description: 'Shows a word and asks for it to be typed',
    html: '<input id="answer">',
    css: 'input { font-size: 2rem }',
    js: 'function render({ data, root, step }) {}',
    fieldSchema: { type: 'object', required: ['word'] },
    sampleData: { word: 'hola' },
  };
  const NAME_TAKEN =
    'You already have a step type named "Typing". Add a new version to it with create_step_type_version, or pick a different name.';

  const ownedTypes = async (owner: string): Promise<string[]> =>
    (await db.select().from(stepTypes).where(eq(stepTypes.userId, owner))).map(
      (stepType) => stepType.name,
    );

  describe('create', () => {
    it('should save the step type with version 1 and its code', async () => {
      const { dryRun, stepType } = await service.create(userId, typing);

      expect(dryRun).toBe(false);
      expect(stepType).toMatchObject({
        name: 'Typing',
        description: typing.description,
        userId,
      });
      expect(stepType?.latestVersion).toMatchObject({
        version: 1,
        fieldSchema: typing.fieldSchema,
        sampleData: typing.sampleData,
        permissions: [],
      });
      const version = await service.findVersion(userId, stepType!.latestVersion.id);
      expect(version).toMatchObject({ html: typing.html, css: typing.css, js: typing.js });
    });

    it('should trim the name', async () => {
      const { stepType } = await service.create(userId, { ...typing, name: '  Typing  ' });

      expect(stepType?.name).toBe('Typing');
    });

    it('should check everything and save nothing on a dry run', async () => {
      const result = await service.create(userId, { ...typing, dryRun: true });

      expect(result).toEqual({ dryRun: true, stepType: null });
      expect(await ownedTypes(userId)).toEqual([]);
    });

    it('should refuse a name the user already has, whatever its capitals, also on a dry run', async () => {
      await service.create(userId, typing);

      for (const again of [
        typing,
        { ...typing, name: 'TYPING' },
        { ...typing, name: 'typing', dryRun: true },
      ]) {
        await expect(service.create(userId, again)).rejects.toThrow(
          new ConflictException(NAME_TAKEN),
        );
      }
      expect(await ownedTypes(userId)).toEqual(['Typing']);
    });

    it('should save one step type when two saves of one name arrive together', async () => {
      const results = await Promise.allSettled([
        service.create(userId, typing),
        service.create(userId, typing),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const refused = results.find((result) => result.status === 'rejected');
      expect((refused as PromiseRejectedResult).reason).toEqual(
        new ConflictException(NAME_TAKEN),
      );
      expect(await ownedTypes(userId)).toEqual(['Typing']);
    });

    it('should refuse with the same sentence when the name is taken between the look and the save', async () => {
      await service.create(userId, typing);
      // The look finds nothing, as it would for a save that started a moment
      // before the other one finished; the unique index then decides.
      vi.spyOn(dao, 'findOwnedByName').mockResolvedValueOnce(null);

      await expect(
        service.create(userId, { ...typing, name: 'TYPING' }),
      ).rejects.toThrow(new ConflictException(NAME_TAKEN));
    });

    it('should treat full-width and other compatibility letters as the plain ones', async () => {
      await service.create(userId, typing);

      await expect(
        service.create(userId, { ...typing, name: '\uff34yping' }),
      ).rejects.toThrow(new ConflictException(NAME_TAKEN));
    });

    it('should refuse a name with a control or invisible character in it', async () => {
      for (const name of ['Typ\u200bing', 'Typing\nTwo', 'Typ\u202eing']) {
        await expect(service.create(userId, { ...typing, name })).rejects.toThrow(
          'name: must not contain control or invisible characters',
        );
      }
    });

    it('should save the permissions a version asks for', async () => {
      const { stepType } = await service.create(userId, {
        ...typing,
        permissions: ['microphone'],
      });

      expect(stepType?.latestVersion.permissions).toEqual(['microphone']);
    });

    it('should refuse a field schema or sample data that is too large', async () => {
      const tooLarge = { text: 'x'.repeat(MAX_STEP_TYPE_JSON_LENGTH) };

      await expect(
        service.create(userId, { ...typing, sampleData: tooLarge }),
      ).rejects.toThrow(
        `sampleData: must be at most ${MAX_STEP_TYPE_JSON_LENGTH} characters as JSON`,
      );
      await expect(
        service.create(userId, { ...typing, fieldSchema: tooLarge }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should refuse another step type once the user has as many as allowed', async () => {
      await db.insert(stepTypes).values(
        Array.from({ length: MAX_STEP_TYPES_PER_USER }, (_, index) => ({
          userId,
          name: `Type ${index}`,
        })),
      );

      for (const dryRun of [false, true]) {
        await expect(
          service.create(userId, { ...typing, dryRun }),
        ).rejects.toThrow(
          `You have ${MAX_STEP_TYPES_PER_USER} step types, the most one account can hold`,
        );
      }
      // Another user is not affected.
      await service.create(otherUserId, typing);
    });

    it("should accept a built-in type's name and another user's name", async () => {
      await service.create(otherUserId, typing);

      await service.create(userId, typing);
      await service.create(userId, { ...typing, name: 'FLASH_CARD_GENERAL' });

      expect((await ownedTypes(userId)).sort()).toEqual([
        'FLASH_CARD_GENERAL',
        'Typing',
      ]);
    });

    it('should refuse a blank name, no code, code that is too long, and data that is not an object', async () => {
      for (const wrong of [
        { ...typing, name: '   ' },
        { ...typing, js: '' },
        { ...typing, js: '  \n ' },
        { ...typing, name: 'x'.repeat(101) },
        { ...typing, name: 'Nul\u0000name' },
        { ...typing, js: 'x'.repeat(MAX_STEP_CODE_LENGTH + 1) },
        { ...typing, css: 'x'.repeat(MAX_STEP_CODE_LENGTH + 1) },
        { ...typing, sampleData: [] },
        { ...typing, fieldSchema: 'object' },
        { ...typing, permissions: ['camera'] },
      ]) {
        await expect(
          service.create(userId, wrong as unknown as typeof typing),
        ).rejects.toThrow(BadRequestException);
      }
      expect(await ownedTypes(userId)).toEqual([]);
    });
  });

  describe('createVersion', () => {
    const change = {
      expectedVersion: 1,
      html: typing.html,
      css: 'input { font-size: 3rem }',
      js: typing.js,
      fieldSchema: typing.fieldSchema,
      sampleData: typing.sampleData,
    };

    it('should save the next version and leave the first as it was', async () => {
      const { stepType } = await service.create(userId, typing);

      const second = await service.createVersion(userId, stepType!.id, change);

      expect(second).toMatchObject({ version: 2, fieldSchema: typing.fieldSchema });
      expect((await service.findVersion(userId, second.id)).css).toBe(change.css);
      expect(
        (await service.findVersion(userId, stepType!.latestVersion.id)).css,
      ).toBe(typing.css);
      expect(
        (await service.findOne(userId, stepType!.id)).versions.map((v) => v.version),
      ).toEqual([2, 1]);
    });

    it('should refuse a change based on a version that is no longer the newest', async () => {
      const { stepType } = await service.create(userId, typing);
      await service.createVersion(userId, stepType!.id, change);

      await expect(
        service.createVersion(userId, stepType!.id, change),
      ).rejects.toThrow(
        new ConflictException(
          'Version 2 is the newest, not version 1. Read version 2 and base the change on it',
        ),
      );
    });

    it('should save one version when two changes to the same version arrive together', async () => {
      const { stepType } = await service.create(userId, typing);

      const results = await Promise.allSettled([
        service.createVersion(userId, stepType!.id, change),
        service.createVersion(userId, stepType!.id, change),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      // The second waited for the first, then found version 2 already there.
      // Without the lock it would fail on the database's own constraint instead.
      const refused = results.find((result) => result.status === 'rejected');
      expect((refused as PromiseRejectedResult).reason).toEqual(
        new ConflictException(
          'Version 2 is the newest, not version 1. Read version 2 and base the change on it',
        ),
      );
      expect(
        (await service.findOne(userId, stepType!.id)).versions.map((v) => v.version),
      ).toEqual([2, 1]);
    });

    it('should refuse a change that names a version newer than any that exists', async () => {
      const { stepType } = await service.create(userId, typing);

      await expect(
        service.createVersion(userId, stepType!.id, { ...change, expectedVersion: 2 }),
      ).rejects.toThrow(
        new ConflictException(
          'Version 1 is the newest, not version 2. Read version 1 and base the change on it',
        ),
      );
    });

    it('should refuse another version once the step type has as many as allowed', async () => {
      const { stepType } = await service.create(userId, typing);
      await db.insert(stepTypeVersions).values(
        Array.from({ length: MAX_VERSIONS_PER_STEP_TYPE - 1 }, (_, index) => ({
          stepTypeId: stepType!.id,
          version: index + 2,
        })),
      );

      await expect(
        service.createVersion(userId, stepType!.id, {
          ...change,
          expectedVersion: MAX_VERSIONS_PER_STEP_TYPE,
        }),
      ).rejects.toThrow(
        `This step type has ${MAX_VERSIONS_PER_STEP_TYPE} versions, the most one can hold`,
      );
    });

    it("should throw NotFoundException for a built-in type and for another user's", async () => {
      for (const versionId of [builtInVersionId, othersVersionId]) {
        await expect(
          service.createVersion(userId, await stepTypeIdOf(versionId), change),
        ).rejects.toThrow(new NotFoundException('Step type not found'));
      }
    });

    it('should refuse a change with no code or a version that is not a number', async () => {
      const { stepType } = await service.create(userId, typing);

      for (const wrong of [
        { ...change, js: '' },
        { ...change, expectedVersion: 0 },
        { ...change, expectedVersion: '1' },
      ]) {
        await expect(
          service.createVersion(userId, stepType!.id, wrong as unknown as typeof change),
        ).rejects.toThrow(BadRequestException);
      }
    });
  });
});
