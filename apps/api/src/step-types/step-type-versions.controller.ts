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

/** A version is read by its own id: a step holds only its version's id. */
@Controller('step-type-versions')
@UseGuards(JwtAuthGuard)
export class StepTypeVersionsController {
  constructor(private readonly stepTypesService: StepTypesService) {}

  /** One version with its code, field schema and sample data. */
  @Get(':id')
  async findOne(
    @CurrentUser('sub') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stepTypesService.findVersion(userId, id);
  }
}
