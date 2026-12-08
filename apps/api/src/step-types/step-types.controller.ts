import { Controller, Get, UseGuards } from '@nestjs/common';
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
}
