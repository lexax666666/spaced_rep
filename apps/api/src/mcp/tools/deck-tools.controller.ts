import { UseFilters } from '@nestjs/common';
import { Payload } from '@nestjs/microservices';
import { McpController, Tool } from '@rekog/mcp-nest';
import { z } from 'zod';
import { DecksService } from '../../decks/decks.service';
import { ReviewsService } from '../../reviews/reviews.service';
import { McpUserId } from './mcp-user-id.decorator';
import { ToolErrorFilter } from './tool-error.filter';
import { READ_ONLY, WRITES } from './tool-hints';

// What a deck created through MCP starts with. The user can change them later.
export const MCP_DECK_DEFAULTS = { newCardsPerDay: 20, reviewCardsPerDay: 200 };

const MAX_DECK_NAME_LENGTH = 200;
const MAX_DECK_DESCRIPTION_LENGTH = 2000;

const createDeckParams = z.object({
  name: z.string().trim().min(1).max(MAX_DECK_NAME_LENGTH).describe('The deck name'),
  description: z
    .string()
    .max(MAX_DECK_DESCRIPTION_LENGTH)
    .optional()
    .describe('What the deck is for'),
});

type CreateDeckParams = z.infer<typeof createDeckParams>;

/**
 * MCP tools over the signed-in user's decks. A tool is written like a REST
 * route: it takes the user's id, calls a service and returns a plain object,
 * which mcp-nest sends as JSON text. ToolErrorFilter decides which errors the
 * model may read.
 */
@McpController()
@UseFilters(ToolErrorFilter)
export class DeckToolsController {
  constructor(
    private readonly decksService: DecksService,
    private readonly reviewsService: ReviewsService,
  ) {}

  @Tool({
    name: 'list_decks',
    title: 'List Decks',
    description:
      "Lists the signed-in user's decks with their ids and names, and how many cards of each have something " +
      'to ask right now (dueCards). Read the due cards of a deck with get_due_cards.',
    annotations: READ_ONLY,
  })
  async listDecks(@McpUserId() userId: string) {
    const [decks, dueByDeck] = await Promise.all([
      this.decksService.findAll(userId),
      this.reviewsService.countDueCardsByDeck(userId),
    ]);
    return decks.map(({ id, name, description }) => ({
      id,
      name,
      description,
      dueCards: dueByDeck.get(id) ?? 0,
    }));
  }

  @Tool({
    name: 'create_deck',
    title: 'Create Deck',
    description: 'Creates a deck for the signed-in user and returns it with its id.',
    parameters: createDeckParams,
    annotations: WRITES,
  })
  async createDeck(@Payload() params: CreateDeckParams, @McpUserId() userId: string) {
    const deck = await this.decksService.create(userId, {
      name: params.name,
      description: params.description,
      ...MCP_DECK_DEFAULTS,
    });
    return { id: deck.id, name: deck.name, description: deck.description };
  }
}
