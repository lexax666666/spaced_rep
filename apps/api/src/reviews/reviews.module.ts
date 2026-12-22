import { Module } from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { ReviewsController } from './reviews.controller';
import { FsrsSchedulerModule } from '../fsrs-scheduler/fsrs-scheduler.module';
import { RepositoriesModule } from '../repositories/repositories.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [FsrsSchedulerModule, RepositoriesModule, AuthModule],
  providers: [ReviewsService],
  exports: [ReviewsService],
  controllers: [ReviewsController],
})
export class ReviewsModule {}
