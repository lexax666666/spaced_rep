import { Injectable, NotFoundException } from '@nestjs/common';
import {
  StepTypeVersion,
  StepTypeWithLatestVersion,
  StepTypeWithVersions,
  StepTypesDao,
} from '../repositories/step-types.dao';

@Injectable()
export class StepTypesService {
  constructor(private readonly stepTypesDao: StepTypesDao) {}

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
}
