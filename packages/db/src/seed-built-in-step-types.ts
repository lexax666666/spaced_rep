import { isDeepStrictEqual } from 'node:util';
import { and, eq, isNull, max } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  type BuiltInStepType,
  readBuiltInStepTypes,
} from './built-in-step-types';
import { stepTypes, stepTypeVersions } from './schema';

/** What seeding did with one built-in step type. */
export interface SeededStepType {
  name: string;
  version: number;
  /**
   * created: the version was not there. updated: it, or the type's
   * description, differed from the files. unchanged: the database already
   * held what the files hold. skipped: the database holds a newer version of
   * the type than the files name, and nothing of the type was touched.
   */
  change: 'created' | 'updated' | 'unchanged' | 'skipped';
}

// One transaction's worth of database: what db.transaction hands its callback.
type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/**
 * Writes the built-in step types' files into the database, so every
 * environment holds the same built-in types. It runs after the migrations,
 * with the same command.
 *
 * Each built-in type's files are written into the version its type.json
 * names. A version that is there already is changed in place, whatever it
 * held, and keeps its id, so the steps drawn by it stay as they are: that is
 * for a fix that does not break them. For anything else the files name a
 * higher version, which is added beside the older ones.
 *
 * Files that name a lower version than the newest the database holds are
 * older than the database: an earlier commit is being deployed. That type is
 * skipped, so an old release does not write over what a newer one left.
 *
 * A step type with an owner is never touched, nor a built-in type that has
 * no files. All of them are written, or none.
 */
export async function seedBuiltInStepTypes(
  db: NodePgDatabase,
  builtIns: BuiltInStepType[] = readBuiltInStepTypes(),
): Promise<SeededStepType[]> {
  refuseRepeatedNames(builtIns);

  return db.transaction(async (tx) => {
    const seeded: SeededStepType[] = [];
    // One after the other: they share the transaction's one connection.
    for (const builtIn of builtIns) {
      seeded.push(await seedOne(tx, builtIn));
    }
    return seeded;
  });
}

/** Two folders of one name would write over each other, the last one winning. */
function refuseRepeatedNames(builtIns: BuiltInStepType[]): void {
  const names = new Set<string>();
  for (const { name } of builtIns) {
    if (names.has(name)) {
      throw new Error(`Two built-in step types are named ${name}`);
    }
    names.add(name);
  }
}

type VersionContent = Pick<
  BuiltInStepType,
  'html' | 'css' | 'js' | 'fieldSchema' | 'sampleData'
>;

// The same columns as a row holds them: its JSON columns are not typed.
type SavedContent = Pick<
  typeof stepTypeVersions.$inferSelect,
  keyof VersionContent
>;

function holdsTheSame(saved: SavedContent, files: VersionContent): boolean {
  return (
    saved.html === files.html &&
    saved.css === files.css &&
    saved.js === files.js &&
    // Postgres stores JSON with its keys in an order of its own.
    isDeepStrictEqual(saved.fieldSchema, files.fieldSchema) &&
    isDeepStrictEqual(saved.sampleData, files.sampleData)
  );
}

async function seedOne(
  tx: Transaction,
  builtIn: BuiltInStepType,
): Promise<SeededStepType> {
  const { name, version, description } = builtIn;
  const content: VersionContent = {
    html: builtIn.html,
    css: builtIn.css,
    js: builtIn.js,
    fieldSchema: builtIn.fieldSchema,
    sampleData: builtIn.sampleData,
  };

  // Only a step type with no owner is a built-in one.
  const [existingType] = await tx
    .select()
    .from(stepTypes)
    .where(and(eq(stepTypes.name, name), isNull(stepTypes.userId)))
    .limit(1);
  const stepType =
    existingType ??
    (await tx.insert(stepTypes).values({ name, description }).returning())[0];
  if (!stepType) {
    throw new Error(`The built-in step type ${name} could not be created`);
  }

  // Files older than the database: the whole type stays as it is.
  const [newest] = await tx
    .select({ version: max(stepTypeVersions.version) })
    .from(stepTypeVersions)
    .where(eq(stepTypeVersions.stepTypeId, stepType.id));
  if ((newest?.version ?? 0) > version) {
    return { name, version, change: 'skipped' };
  }

  const hasNewDescription = stepType.description !== description;
  if (hasNewDescription) {
    await tx
      .update(stepTypes)
      .set({ description, updatedAt: new Date() })
      .where(eq(stepTypes.id, stepType.id));
  }

  const [existingVersion] = await tx
    .select()
    .from(stepTypeVersions)
    .where(
      and(
        eq(stepTypeVersions.stepTypeId, stepType.id),
        eq(stepTypeVersions.version, version),
      ),
    )
    .limit(1);
  if (!existingVersion) {
    await tx
      .insert(stepTypeVersions)
      .values({ stepTypeId: stepType.id, version, ...content });
    return { name, version, change: 'created' };
  }

  const hasNewContent = !holdsTheSame(existingVersion, content);
  if (hasNewContent) {
    await tx
      .update(stepTypeVersions)
      .set(content)
      .where(eq(stepTypeVersions.id, existingVersion.id));
  }

  return {
    name,
    version,
    change: hasNewContent || hasNewDescription ? 'updated' : 'unchanged',
  };
}
