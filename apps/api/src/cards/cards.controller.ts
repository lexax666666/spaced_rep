import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  ParseUUIDPipe,
  Body,
  Headers,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { CardsService } from './cards.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type {
  CreateCardDto,
  CreateCardsBatchDto,
  UpdateCardDto,
} from './cards.dto';

@Controller('decks/:deckId/cards')
@UseGuards(JwtAuthGuard)
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  @Post()
  async create(
    @CurrentUser('sub') userId: string,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Body() dto: CreateCardDto,
  ) {
    return this.cardsService.create(userId, deckId, dto);
  }

  /**
   * Saves 1 to 100 cards, all or none. `dryRun: true` in the body only checks
   * them. Send an `Idempotency-Key` header to make a retry count once.
   */
  @Post('batch')
  async createMany(
    @CurrentUser('sub') userId: string,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Body() dto: CreateCardsBatchDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.cardsService.createMany(
      userId,
      deckId,
      dto,
      idempotencyKey,
    );
    // A dry run made nothing, so it is not a 201.
    res.status(result.dryRun ? HttpStatus.OK : HttpStatus.CREATED);
    return result;
  }

  @Get()
  async findAll(
    @CurrentUser('sub') userId: string,
    @Param('deckId', ParseUUIDPipe) deckId: string,
  ) {
    return this.cardsService.findAll(userId, deckId);
  }

  @Get(':id')
  async findOne(
    @CurrentUser('sub') userId: string,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cardsService.findOne(userId, deckId, id);
  }

  @Patch(':id')
  async update(
    @CurrentUser('sub') userId: string,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCardDto,
  ) {
    return this.cardsService.update(userId, deckId, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser('sub') userId: string,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cardsService.remove(userId, deckId, id);
  }
}
