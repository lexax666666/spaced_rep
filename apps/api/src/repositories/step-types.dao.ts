import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE_DB } from '../db/database.module';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  InferSelectModel,
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  or,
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
}
