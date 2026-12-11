import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { StepTypesService } from './step-types.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type {
  CreateStepTypeDto,
  CreateStepTypeVersionDto,
} from './step-types.dto';

@Controller('step-types')
@UseGuards(JwtAuthGuard)
export class StepTypesController {
  constructor(private readonly stepTypesService: StepTypesService) {}

  @Get()
  async findAll(@CurrentUser('sub') userId: string) {
    return this.stepTypesService.findAll(userId);
  }

  /**
   * Saves a step type the user owns, with its version 1. `dryRun: true` in
   * the body only checks it.
   */
  @Post()
  async create(
    @CurrentUser('sub') userId: string,
    @Body() dto: CreateStepTypeDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.stepTypesService.create(userId, dto);
    // A dry run made nothing, so it is not a 201.
    res.status(result.dryRun ? HttpStatus.OK : HttpStatus.CREATED);
    return result;
  }

  /** One step type and a summary of each version, without their code. */
  @Get(':id')
  async findOne(
    @CurrentUser('sub') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stepTypesService.findOne(userId, id);
  }

  /** Adds the next version to one of the user's own step types. */
  @Post(':id/versions')
  async createVersion(
    @CurrentUser('sub') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateStepTypeVersionDto,
  ) {
    return this.stepTypesService.createVersion(userId, id, dto);
  }
}
