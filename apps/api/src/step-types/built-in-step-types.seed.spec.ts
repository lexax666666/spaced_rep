import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  type BuiltInStepType,
  MAX_STEP_CODE_LENGTH,
  readBuiltInStepType,
  readBuiltInStepTypes,
  seedBuiltInStepTypes,
  stepTypes,
  stepTypeVersions,
  users,
} from '@repo/db';
import {
  clearAllTables,
  getTestDatabase,
  insertStepTypeVersion,
} from '../test/test-helpers';
import { createStepTypeSchema } from './step-types.dto';

const typing: BuiltInStepType = {
  name: 'TYPING',
  description: 'Shows a word and asks for it to be typed',
  version: 1,
  html: '<input id="answer">',
  css: 'input { font-size: 2rem }',
  js: 'function render({ data, root, step }) {}',
  // Postgres keeps a JSON object's keys in an order of its own (shorter
  // first), which is not the order written here.
  fieldSchema: {
    type: 'object',
    properties: { word: { type: 'string' }, hint: { type: 'string' } },
    required: ['word'],
  },
  sampleData: { word: 'hola', hint: 'a greeting' },
};

const codeOf = ({
  html,
  css,
  js,
  fieldSchema,
  sampleData,
}: BuiltInStepType) => ({
  html,
  css,
  js,
  fieldSchema,
  sampleData,
});

describe('seedBuiltInStepTypes', () => {
  let db: NodePgDatabase;

  beforeAll(() => {
    db = getTestDatabase();
  });

  beforeEach(async () => {
    await clearAllTables(db);
  });

  /** The built-in step types of this name, which should be one or none. */
  const builtInTypes = (name: string) =>
    db
      .select()
      .from(stepTypes)
      .where(and(eq(stepTypes.name, name), isNull(stepTypes.userId)));

  /**
   * Every step type and version row with the transaction that last wrote it
   * (xmin): a row that was written again, even with what it held, has another.
   */
  const rowWrites = async (): Promise<string[]> => {
    const { rows } = await db.execute<{ row: string }>(sql`
      SELECT 'type ' || id || ' ' || xmin AS row FROM step_types
      UNION ALL
      SELECT 'version ' || id || ' ' || xmin FROM step_type_versions
      ORDER BY 1`);
    return rows.map(({ row }) => row);
  };

  /** The versions of the built-in step type of this name, oldest first. */
  const versionsOf = (name: string) =>
    db
      .select({ version: stepTypeVersions })
      .from(stepTypeVersions)
      .innerJoin(stepTypes, eq(stepTypes.id, stepTypeVersions.stepTypeId))
      .where(and(eq(stepTypes.name, name), isNull(stepTypes.userId)))
      .orderBy(asc(stepTypeVersions.version))
      .then((rows) => rows.map((row) => row.version));

  it('should create a built-in step type and its version from the files', async () => {
    const result = await seedBuiltInStepTypes(db, [typing]);

    expect(result).toEqual([{ name: 'TYPING', version: 1, change: 'created' }]);
    const [stepType] = await builtInTypes('TYPING');
    expect(stepType).toMatchObject({
      userId: null,
      description: typing.description,
    });
    const versions = await versionsOf('TYPING');
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, ...codeOf(typing) });
  });

  it('should fill a version that has no code yet, and keep its id so its steps still point at it', async () => {
    // What migration 0010 left: the built-in type with an empty version 1.
    const versionId = await insertStepTypeVersion(db, { name: 'TYPING' });

    const result = await seedBuiltInStepTypes(db, [typing]);

    expect(result).toEqual([{ name: 'TYPING', version: 1, change: 'updated' }]);
    const versions = await versionsOf('TYPING');
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ id: versionId, ...codeOf(typing) });
    expect((await builtInTypes('TYPING'))[0].description).toBe(
      typing.description,
    );
  });

  it('should write nothing the second time', async () => {
    await seedBuiltInStepTypes(db, [typing]);
    const before = await rowWrites();

    const result = await seedBuiltInStepTypes(db, [typing]);

    expect(result).toEqual([
      { name: 'TYPING', version: 1, change: 'unchanged' },
    ]);
    expect(await rowWrites()).toEqual(before);
    expect(await versionsOf('TYPING')).toHaveLength(1);
  });

  it('should put the files back over a version that was changed in the database', async () => {
    await seedBuiltInStepTypes(db, [typing]);
    await db.update(stepTypeVersions).set({
      js: 'function render() { /* edited by hand */ }',
      sampleData: {},
    });

    const result = await seedBuiltInStepTypes(db, [typing]);

    expect(result[0].change).toBe('updated');
    expect((await versionsOf('TYPING'))[0]).toMatchObject(codeOf(typing));
  });

  it('should update only the description when only that changed', async () => {
    await seedBuiltInStepTypes(db, [typing]);

    const result = await seedBuiltInStepTypes(db, [
      { ...typing, description: 'Type the word you see' },
    ]);

    expect(result[0].change).toBe('updated');
    expect((await builtInTypes('TYPING'))[0].description).toBe(
      'Type the word you see',
    );
  });

  it('should add a version when the files name a higher one, and leave the older as it was', async () => {
    await seedBuiltInStepTypes(db, [typing]);
    const second = {
      ...typing,
      version: 2,
      js: 'function render({ data, root, step, mode }) { /* asks differently */ }',
    };

    const result = await seedBuiltInStepTypes(db, [second]);

    expect(result).toEqual([{ name: 'TYPING', version: 2, change: 'created' }]);
    const versions = await versionsOf('TYPING');
    expect(versions.map((version) => version.version)).toEqual([1, 2]);
    expect(versions[0].js).toBe(typing.js);
    expect(versions[1].js).toBe(second.js);
    expect(await builtInTypes('TYPING')).toHaveLength(1);
  });

  it('should skip a type when the database holds a newer version than the files name', async () => {
    // A newer release left version 2; an older commit is then deployed.
    await seedBuiltInStepTypes(db, [typing]);
    const newer = {
      ...typing,
      version: 2,
      description: 'Type the word you see',
    };
    await seedBuiltInStepTypes(db, [newer]);
    const before = await rowWrites();

    const result = await seedBuiltInStepTypes(db, [
      { ...typing, js: 'function render() { /* older */ }' },
    ]);

    expect(result).toEqual([{ name: 'TYPING', version: 1, change: 'skipped' }]);
    expect(await rowWrites()).toEqual(before);
    expect((await versionsOf('TYPING'))[0].js).toBe(typing.js);
    expect((await builtInTypes('TYPING'))[0].description).toBe(
      newer.description,
    );
  });

  it("should leave a user's own step type of the same name alone", async () => {
    const [owner] = await db
      .insert(users)
      .values({ email: 'owner@example.com' })
      .returning();
    await insertStepTypeVersion(db, { userId: owner.id, name: 'TYPING' });
    const before = await rowWrites();

    await seedBuiltInStepTypes(db, [typing]);

    // Its two rows are among the rows now, untouched.
    expect(await rowWrites()).toEqual(expect.arrayContaining(before));
    expect(await builtInTypes('TYPING')).toHaveLength(1);
  });

  it('should leave a built-in step type that has no files alone', async () => {
    await insertStepTypeVersion(db, { name: 'CHESS' });
    const before = await rowWrites();

    await seedBuiltInStepTypes(db, [typing]);

    expect(await rowWrites()).toEqual(expect.arrayContaining(before));
    expect(await versionsOf('CHESS')).toHaveLength(1);
  });

  it('should write all of them or none', async () => {
    const tooLong = {
      ...typing,
      name: 'TOO_LONG',
      js: 'x'.repeat(MAX_STEP_CODE_LENGTH + 1),
    };

    await expect(seedBuiltInStepTypes(db, [typing, tooLong])).rejects.toThrow();

    expect(await builtInTypes('TYPING')).toEqual([]);
  });

  it('should refuse two built-in step types of one name, and write neither', async () => {
    const other = { ...typing, version: 2 };

    await expect(seedBuiltInStepTypes(db, [typing, other])).rejects.toThrow(
      'Two built-in step types are named TYPING',
    );

    expect(await builtInTypes('TYPING')).toEqual([]);
  });

  it("should seed the app's own built-in types when given none: the flashcard from its files", async () => {
    const flashcard = readBuiltInStepType('flash-card-general');
    await insertStepTypeVersion(db, { name: 'FLASH_CARD_GENERAL' });

    const result = await seedBuiltInStepTypes(db);

    expect(result).toContainEqual({
      name: 'FLASH_CARD_GENERAL',
      version: 1,
      change: 'updated',
    });
    expect((await versionsOf('FLASH_CARD_GENERAL'))[0]).toMatchObject(
      codeOf(flashcard),
    );
    // And a deploy that changes no file writes nothing.
    expect(await seedBuiltInStepTypes(db)).toContainEqual({
      name: 'FLASH_CARD_GENERAL',
      version: 1,
      change: 'unchanged',
    });
  });

  it("should hold the app's own built-in types to the limits a user's step type has", () => {
    for (const builtIn of readBuiltInStepTypes()) {
      const checked = createStepTypeSchema.safeParse(builtIn);

      expect(checked.error?.issues ?? []).toEqual([]);
      // Nothing about the name is put right on the way in, such as spaces.
      expect(checked.data?.name).toBe(builtIn.name);
    }
  });
});
