import { Injectable } from '@nestjs/common';
import {
  StepTypeWithLatestVersion,
  StepTypesDao,
} from '../repositories/step-types.dao';

@Injectable()
export class StepTypesService {
  constructor(private readonly stepTypesDao: StepTypesDao) {}

  /** The built-in step types plus the user's own, each with its current version. */
  async findAll(userId: string): Promise<StepTypeWithLatestVersion[]> {
    return this.stepTypesDao.getStepTypesForUser(userId);
  }
}
