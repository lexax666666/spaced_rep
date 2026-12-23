import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/validation';
import { ReviewsService } from './reviews.service';
import { dueCardsQuerySchema, type DueCardsQuery } from './reviews.dto';

@Controller('decks/:deckId')
@UseGuards(JwtAuthGuard)
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  /** The cards of a deck with something to ask right now. */
  @Get('due-cards')
  findDue(
    @CurrentUser('sub') userId: string,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Query(new ZodValidationPipe(dueCardsQuerySchema)) query: DueCardsQuery,
  ) {
    return this.reviewsService.findDueCards(userId, deckId, query.limit);
  }
}
