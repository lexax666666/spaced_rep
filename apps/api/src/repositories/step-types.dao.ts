import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE_DB } from '../db/database.module';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  InferSelectModel,
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  max,
  or,
  sql,
} from 'drizzle-orm';
import { stepTypes, stepTypeVersions } from '@repo/db';

export type StepType = InferSelectModel<typeof stepTypes>;
export type StepTypeVersion = InferSelectModel<typeof stepTypeVersions>;

// A version without its code, which can be large.
export type StepTypeVersionSummary = Pick<
  StepTypeVersion,
  | 'id'
  | 'version'
  | 'permissions'
  | 'fieldSchema'
  | 'sampleData'
  | 'createdAt'
>;

export interface StepTypeWithLatestVersion extends StepType {
  latestVersion: StepTypeVersionSummary;
}

export interface InsertStepTypeInput {
  userId: string;
  name: string;
  description: string;
}

export interface InsertStepTypeVersionInput {
  stepTypeId: string;
  version: number;
  html: string;
  css: string;
  js: string;
  fieldSchema: Record<string, unknown>;
  sampleData: Record<string, unknown>;
  permissions: StepTypeVersion['permissions'];
}

/** A version a user may build steps from, with the name of its step type. */
export interface UsableVersion {
  version: StepTypeVersion;
  stepTypeName: string;
}

export interface StepTypeWithVersions extends StepType {
  /** Every version, newest first, without its code. */
  versions: StepTypeVersionSummary[];
}

// The columns of a version that are not its code.
const versionSummary = {
  id: stepTypeVersions.id,
  version: stepTypeVersions.version,
  permissions: stepTypeVersions.permissions,
  fieldSchema: stepTypeVersions.fieldSchema,
  sampleData: stepTypeVersions.sampleData,
  createdAt: stepTypeVersions.createdAt,
};

// A user can use the built-in step types (no owner) and their own.
const usableBy = (userId: string) =>
  or(isNull(stepTypes.userId), eq(stepTypes.userId, userId));

@Injectable()
export class StepTypesDao {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase) {}

  /**
   * The step types a user can build steps from, each with its current
   * version. A step type that has no version yet cannot be used and is left out.
   */
  async getStepTypesForUser(
    userId: string,
  ): Promise<StepTypeWithLatestVersion[]> {
    const types = await this.db
      .select()
      .from(stepTypes)
      .where(usableBy(userId))
      .orderBy(asc(stepTypes.name), asc(stepTypes.id));
    if (types.length === 0) return [];

    // One row per step type: its highest version.
    const latestVersions = await this.db
      .selectDistinctOn([stepTypeVersions.stepTypeId], {
        ...versionSummary,
        stepTypeId: stepTypeVersions.stepTypeId,
      })
      .from(stepTypeVersions)
      .where(
        inArray(
          stepTypeVersions.stepTypeId,
          types.map((type) => type.id),
        ),
      )
      .orderBy(stepTypeVersions.stepTypeId, desc(stepTypeVersions.version));

    const latestByTypeId = new Map<string, StepTypeVersionSummary>(
      latestVersions.map(({ stepTypeId, ...summary }) => [stepTypeId, summary]),
    );

    return types.flatMap((type) => {
      const latestVersion = latestByTypeId.get(type.id);
      return latestVersion ? [{ ...type, latestVersion }] : [];
    });
  }

  /**
   * One version with its code, if this user may use its step type: a built-in
   * type or their own. Anyone else's reads as missing.
   */
  async getUsableVersion(
    userId: string,
    versionId: string,
  ): Promise<StepTypeVersion | null> {
    const [row] = await this.db
      .select({ version: stepTypeVersions })
      .from(stepTypeVersions)
      .innerJoin(stepTypes, eq(stepTypes.id, stepTypeVersions.stepTypeId))
      .where(and(eq(stepTypeVersions.id, versionId), usableBy(userId)))
      .limit(1);

    return row?.version ?? null;
  }

  /** One step type this user may use, with a summary of each of its versions. */
  async getStepTypeWithVersions(
    userId: string,
    stepTypeId: string,
  ): Promise<StepTypeWithVersions | null> {
    const [type] = await this.db
      .select()
      .from(stepTypes)
      .where(and(eq(stepTypes.id, stepTypeId), usableBy(userId)))
      .limit(1);
    if (!type) return null;

    const versions = await this.db
      .select(versionSummary)
      .from(stepTypeVersions)
      .where(eq(stepTypeVersions.stepTypeId, stepTypeId))
      .orderBy(desc(stepTypeVersions.version));

    return { ...type, versions };
  }

  /**
   * One of the user's own step types by name, whatever its capitals. A
   * built-in type of that name is not theirs and is not returned.
   */
  async findOwnedByName(userId: string, name: string): Promise<StepType | null> {
    const [row] = await this.db
      .select()
      .from(stepTypes)
      .where(
        and(
          eq(stepTypes.userId, userId),
          sql`lower(${stepTypes.name}) = lower(${name})`,
        ),
      )
      .limit(1);

    return row ?? null;
  }

  /** How many step types a user owns. */
  async countOwnedStepTypes(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(stepTypes)
      .where(eq(stepTypes.userId, userId));

    return row.total;
  }

  /**
   * Fails with a unique violation when this user already has a step type of
   * that name, whatever its capitals.
   */
  async insertStepType(
    input: InsertStepTypeInput,
    tx?: NodePgDatabase,
  ): Promise<StepType> {
    const db = tx ?? this.db;
    const [row] = await db.insert(stepTypes).values(input).returning();
    return row;
  }

  /** Returns the new version without its code. */
  async insertVersion(
    input: InsertStepTypeVersionInput,
    tx?: NodePgDatabase,
  ): Promise<StepTypeVersionSummary> {
    const db = tx ?? this.db;
    const [row] = await db
      .insert(stepTypeVersions)
      .values(input)
      .returning(versionSummary);
    return row;
  }

  /**
   * Reads one of the user's own step types and locks its row until the
   * transaction ends, so two new versions are numbered one after the other.
   * A built-in type and another user's both read as missing.
   */
  async getOwnedStepTypeForUpdate(
    userId: string,
    stepTypeId: string,
    tx: NodePgDatabase,
  ): Promise<StepType | null> {
    const [row] = await tx
      .select()
      .from(stepTypes)
      .where(and(eq(stepTypes.id, stepTypeId), eq(stepTypes.userId, userId)))
      .limit(1)
      .for('update');

    return row ?? null;
  }

  /** The highest version number a step type has, or 0 when it has none. */
  async getLatestVersionNumber(
    stepTypeId: string,
    tx?: NodePgDatabase,
  ): Promise<number> {
    const db = tx ?? this.db;
    const [row] = await db
      .select({ latest: max(stepTypeVersions.version) })
      .from(stepTypeVersions)
      .where(eq(stepTypeVersions.stepTypeId, stepTypeId));

    return row.latest ?? 0;
  }

  /** Of the given version ids, the ones this user may build a step from. */
  async findUsableVersionIds(
    userId: string,
    versionIds: string[],
    tx?: NodePgDatabase,
  ): Promise<string[]> {
    const db = tx ?? this.db;
    if (versionIds.length === 0) return [];

    const rows = await db
      .select({ id: stepTypeVersions.id })
      .from(stepTypeVersions)
      .innerJoin(stepTypes, eq(stepTypes.id, stepTypeVersions.stepTypeId))
      .where(and(inArray(stepTypeVersions.id, versionIds), usableBy(userId)));

    return rows.map((row) => row.id);
  }

  /**
   * Of the given version ids, the versions this user may build a step from,
   * each with its code and the name of its step type.
   */
  async getUsableVersions(
    userId: string,
    versionIds: string[],
  ): Promise<UsableVersion[]> {
    if (versionIds.length === 0) return [];

    return this.db
      .select({ version: stepTypeVersions, stepTypeName: stepTypes.name })
      .from(stepTypeVersions)
      .innerJoin(stepTypes, eq(stepTypes.id, stepTypeVersions.stepTypeId))
      .where(and(inArray(stepTypeVersions.id, versionIds), usableBy(userId)));
  }
}
