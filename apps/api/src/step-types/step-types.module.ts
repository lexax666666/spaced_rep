import { Module } from '@nestjs/common';
import { StepTypesService } from './step-types.service';
import { StepTypesController } from './step-types.controller';
import { StepTypeVersionsController } from './step-type-versions.controller';
import { RepositoriesModule } from '../repositories/repositories.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [RepositoriesModule, AuthModule],
  providers: [StepTypesService],
  exports: [StepTypesService],
  controllers: [StepTypesController, StepTypeVersionsController],
})
export class StepTypesModule {}
