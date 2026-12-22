import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/validation';
import { ReviewsService } from './reviews.service';
import {
  dueCardsQuerySchema,
  reviewCardSchema,
  type DueCardsQuery,
  type ReviewCardDto,
} from './reviews.dto';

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

  /**
   * Records one review of a card: a rating for each step the user was asked.
   * Answers with the card and all of its steps as they are after it.
   */
  @Post('cards/:cardId/reviews')
  review(
    @CurrentUser('sub') userId: string,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body(new ZodValidationPipe(reviewCardSchema)) dto: ReviewCardDto,
  ) {
    return this.reviewsService.reviewCard(userId, deckId, cardId, dto);
  }
}
