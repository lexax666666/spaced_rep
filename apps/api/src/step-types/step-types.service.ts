import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { STEP_TYPES_OWNER_NAME_UNIQUE } from '@repo/db';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE_DB } from '../db/database.module';
import {
  StepTypeVersion,
  StepTypeVersionSummary,
  StepTypeWithLatestVersion,
  StepTypeWithVersions,
  StepTypesDao,
} from '../repositories/step-types.dao';
import { violatedConstraint } from '../common/db-errors';
import { parseWith } from '../common/validation';
import {
  CreateStepTypeDto,
  CreateStepTypeVersionDto,
  MAX_STEP_TYPES_PER_USER,
  MAX_VERSIONS_PER_STEP_TYPE,
  createStepTypeSchema,
  createStepTypeVersionSchema,
} from './step-types.dto';

/** What creating a step type answers. */
export interface CreateStepTypeResult {
  /** True when the step type was only checked. */
  dryRun: boolean;
  /** The new step type with its version 1; null for a dry run. */
  stepType: StepTypeWithLatestVersion | null;
}

/**
 * A name is used once per user. The sentence names both ways out, for an AI
 * to act on. A built-in type's name is free to use: a user may have their
 * own "Chess" beside the built-in one.
 */
const nameTaken = (name: string): ConflictException =>
  new ConflictException(
    `You already have a step type named "${name}". ` +
      'Add a new version to it with create_step_type_version, or pick a different name.',
  );

@Injectable()
export class StepTypesService {
  constructor(
    private readonly stepTypesDao: StepTypesDao,
    @Inject(DRIZZLE_DB) private readonly db: NodePgDatabase,
  ) {}

  /** The built-in step types plus the user's own, each with its current version. */
  async findAll(userId: string): Promise<StepTypeWithLatestVersion[]> {
    return this.stepTypesDao.getStepTypesForUser(userId);
  }

  /** One step type the user may use, with a summary of each version. */
  async findOne(
    userId: string,
    stepTypeId: string,
  ): Promise<StepTypeWithVersions> {
    const stepType = await this.stepTypesDao.getStepTypeWithVersions(
      userId,
      stepTypeId,
    );
    if (!stepType) {
      throw new NotFoundException('Step type not found');
    }
    return stepType;
  }

  /** One version with its code. Another user's reads as missing. */
  async findVersion(
    userId: string,
    versionId: string,
  ): Promise<StepTypeVersion> {
    const version = await this.stepTypesDao.getUsableVersion(userId, versionId);
    if (!version) {
      throw new NotFoundException('Step type version not found');
    }
    return version;
  }

  /**
   * Saves a step type the user owns, with its version 1. The code is only
   * stored: the api never runs it. With `dryRun` everything is checked and
   * nothing is saved.
   */
  async create(
    userId: string,
    dto: CreateStepTypeDto | undefined,
  ): Promise<CreateStepTypeResult> {
    const { dryRun, name, description, ...version } = parseWith(
      createStepTypeSchema,
      dto,
    );

    // Both looked up before the insert, so a dry run reports them too.
    const taken = await this.stepTypesDao.findOwnedByName(userId, name);
    if (taken) {
      throw nameTaken(taken.name);
    }
    const owned = await this.stepTypesDao.countOwnedStepTypes(userId);
    if (owned >= MAX_STEP_TYPES_PER_USER) {
      throw new BadRequestException(
        `You have ${MAX_STEP_TYPES_PER_USER} step types, the most one account can hold`,
      );
    }
    if (dryRun) {
      return { dryRun: true, stepType: null };
    }

    try {
      const stepType = await this.db.transaction(async (tx) => {
        const created = await this.stepTypesDao.insertStepType(
          { userId, name, description },
          tx,
        );
        const latestVersion = await this.stepTypesDao.insertVersion(
          { stepTypeId: created.id, version: 1, ...version },
          tx,
        );
        return { ...created, latestVersion };
      });
      return { dryRun: false, stepType };
    } catch (error) {
      // Two saves of one name at the same moment: the unique index lets one
      // through, and the other reads the same sentence, with the name as it
      // was saved.
      if (violatedConstraint(error) === STEP_TYPES_OWNER_NAME_UNIQUE) {
        const winner = await this.stepTypesDao.findOwnedByName(userId, name);
        throw nameTaken(winner?.name ?? name);
      }
      throw error;
    }
  }

  /**
   * Adds the next version to one of the user's own step types. Steps keep
   * the version they were made with; nothing moves to the new one by itself.
   */
  async createVersion(
    userId: string,
    stepTypeId: string,
    dto: CreateStepTypeVersionDto | undefined,
  ): Promise<StepTypeVersionSummary> {
    const { expectedVersion, ...version } = parseWith(
      createStepTypeVersionSchema,
      dto,
    );

    return this.db.transaction(async (tx) => {
      // The lock makes two changes take turns, so they cannot both become
      // the same version number.
      const stepType = await this.stepTypesDao.getOwnedStepTypeForUpdate(
        userId,
        stepTypeId,
        tx,
      );
      if (!stepType) {
        throw new NotFoundException('Step type not found');
      }

      const latest = await this.stepTypesDao.getLatestVersionNumber(
        stepTypeId,
        tx,
      );
      if (latest !== expectedVersion) {
        throw new ConflictException(
          `Version ${latest} is the newest, not version ${expectedVersion}. ` +
            `Read version ${latest} and base the change on it`,
        );
      }

      if (latest >= MAX_VERSIONS_PER_STEP_TYPE) {
        throw new BadRequestException(
          `This step type has ${MAX_VERSIONS_PER_STEP_TYPE} versions, the most one can hold`,
        );
      }

      return this.stepTypesDao.insertVersion(
        { stepTypeId, version: latest + 1, ...version },
        tx,
      );
    });
  }
}
