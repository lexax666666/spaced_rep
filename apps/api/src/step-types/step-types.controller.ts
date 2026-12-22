import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { StepTypesService } from './step-types.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';

@Controller('step-types')
@UseGuards(JwtAuthGuard)
export class StepTypesController {
  constructor(private readonly stepTypesService: StepTypesService) {}

  @Get()
  async findAll(@CurrentUser('sub') userId: string) {
    return this.stepTypesService.findAll(userId);
  }

  /** One step type and a summary of each version, without their code. */
  @Get(':id')
  async findOne(
    @CurrentUser('sub') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stepTypesService.findOne(userId, id);
  }
}
