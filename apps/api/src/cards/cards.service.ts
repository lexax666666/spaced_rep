import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DRIZZLE_DB } from '../db/database.module';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { InferSelectModel } from 'drizzle-orm';
import { MAX_IDEMPOTENCY_KEY_LENGTH, cards, decks } from '@repo/db';
import { CardsDao, CardsPageRequest } from '../repositories/cards.dao';
import {
  Step,
  StepsDao,
  SyncStepInput,
  positionForIndex,
} from '../repositories/steps.dao';
import { DecksDao } from '../repositories/decks.dao';
import { CardTemplatesDao } from '../repositories/card-templates.dao';
import {
  StepTypesDao,
  type UsableVersion,
} from '../repositories/step-types.dao';
import { IdempotencyKeysDao } from '../repositories/idempotency-keys.dao';
import {
  CreateCardDto,
  CreateCardsBatchDto,
  MAX_PREVIEW_CODE_LENGTH,
  MAX_PREVIEW_SOURCES,
  type PreviewCards,
  type PreviewCardsDto,
  UpdateCardDto,
  createCardSchema,
  createCardsBatchSchema,
  previewCardsSchema,
  updateCardSchema,
} from './cards.dto';
import { isUniqueViolation } from '../common/db-errors';
import { toPage } from '../common/pagination';
import { stableJson } from '../common/stable-json';
import { parseWith, text } from '../common/validation';
import { z } from 'zod';

type Card = InferSelectModel<typeof cards>;
type Deck = InferSelectModel<typeof decks>;
export type CardWithSteps = Card & { steps: Step[] };

/** What saving a batch of cards answers, and what a retry is answered with. */
export interface CreateCardsResult {
  /** True when the batch was only checked. */
  dryRun: boolean;
  /** How many cards were saved, or would be. */
  cards: number;
  /**
   * The new cards' ids, in the order they were sent. Empty for a dry run.
   * A retry gets the ids the first save made, also if a card was deleted since.
   */
  cardIds: string[];
}

// A key is the client's own text: bounded, and storable in Postgres.
const idempotencyKeySchema = z.object({
  idempotencyKey: text(MAX_IDEMPOTENCY_KEY_LENGTH).min(1),
});

type BatchCard = { steps: { id?: string; stepTypeVersionId: string }[] };

/** Cards checked for a preview, with what is needed to draw them. Nothing in it was saved. */
export interface CheckedCardsPreview {
  /** The deck the cards are meant for, when the request named one. */
  deck: { id: string; name: string } | null;
  /** The cards as sent, checked the way a save checks them. */
  cards: PreviewCards['cards'];
  /** The saved versions the steps name, each once, with its code. */
  versions: UsableVersion[];
  /** The drafts the steps name. */
  drafts: PreviewCards['drafts'];
  /** How many drafts were sent that no step names. They are left out. */
  unusedDrafts: number;
}

export interface CardsPage {
  deck: Deck;
  cards: CardWithSteps[];
  /** Pass as the cursor for the next page; null on the last page. */
  nextCursor: string | null;
  /** How many cards the deck has in all. */
  total: number;
}

@Injectable()
export class CardsService {
  constructor(
    private readonly cardsDao: CardsDao,
    private readonly stepsDao: StepsDao,
    private readonly decksDao: DecksDao,
    private readonly cardTemplatesDao: CardTemplatesDao,
    private readonly stepTypesDao: StepTypesDao,
    private readonly idempotencyKeysDao: IdempotencyKeysDao,
    @Inject(DRIZZLE_DB) private readonly db: NodePgDatabase,
  ) {}

  async create(
    userId: string,
    deckId: string,
    // Undefined when the request has no body.
    dto: CreateCardDto | undefined,
  ): Promise<CardWithSteps> {
    const deck = await this.decksDao.getDeckForUser(userId, deckId);
    if (!deck) {
      throw new NotFoundException('Deck not found');
    }

    // A request without a body is treated as an empty card.
    const input = parseWith(createCardSchema, dto ?? {});
    const stepInputs = input.steps;
    if (stepInputs.some((step) => step.id)) {
      throw new BadRequestException('steps must not carry an id on create');
    }
    // The template is only recorded. The client copies its step definitions
    // into `steps`, so a card can start from a template and then diverge.
    const templateId = await this.resolveTemplateId(userId, input.templateId);

    return this.db.transaction(async (tx) => {
      // Hold the deck so it cannot be deleted between the check and the insert.
      const liveDeck = await this.decksDao.getDeckForUserForShare(
        userId,
        deckId,
        tx,
      );
      if (!liveDeck) {
        throw new NotFoundException('Deck not found');
      }

      await this.assertStepTypeVersionsUsable(userId, stepInputs, tx);

      const card = await this.cardsDao.insertCard(
        { userId, deckId, templateId },
        tx,
      );
      const cardSteps = await this.stepsDao.insertStepsInOrder(
        card.id,
        stepInputs,
        tx,
      );

      return { ...card, steps: cardSteps };
    });
  }

  /**
   * Saves 1 to 100 cards in one transaction: all of them or none. With
   * `dryRun` it runs the same checks and saves nothing.
   *
   * A save sent with an idempotency key is recorded under it, so sending the
   * same request again with the same key answers with the first result and
   * saves nothing more. The same key with a different request is a 409.
   */
  async createMany(
    userId: string,
    deckId: string,
    dto: CreateCardsBatchDto | undefined,
    idempotencyKey?: string,
  ): Promise<CreateCardsResult> {
    const input = parseWith(createCardsBatchSchema, dto);
    this.assertNoStepIds(input.cards);
    const key =
      idempotencyKey === undefined
        ? undefined
        : {
            userId,
            key: parseWith(idempotencyKeySchema, { idempotencyKey })
              .idempotencyKey,
            requestHash: hashRequest(deckId, input.cards),
          };

    // A retry is answered before the deck is looked at: the first save
    // happened, whatever became of the deck since.
    const earlier = key && !input.dryRun ? await this.earlierAnswer(key) : null;
    if (earlier) {
      return earlier;
    }

    const deck = await this.decksDao.getDeckForUser(userId, deckId);
    if (!deck) {
      throw new NotFoundException('Deck not found');
    }

    if (input.dryRun) {
      await this.assertBatchVersionsUsable(userId, input.cards, this.db);
      return { dryRun: true, cards: input.cards.length, cardIds: [] };
    }

    try {
      return await this.saveBatch(userId, deckId, input.cards, key);
    } catch (error) {
      // The key's unique index is the only one a new card's save can break:
      // the same key was recorded by a request that ran at the same time, and
      // this one's cards were rolled back with its transaction. Any other
      // error finds no recorded answer and is thrown on.
      const winner =
        key && isUniqueViolation(error) ? await this.earlierAnswer(key) : null;
      if (winner) {
        return winner;
      }
      throw error;
    }
  }

  /**
   * Checks cards the way a save does and returns what is needed to show them:
   * the code of every step type version they name, and the drafts they use.
   * A draft is step type code that is not saved, sent with the cards. Saves
   * nothing.
   */
  async previewMany(
    userId: string,
    dto: PreviewCardsDto | undefined,
  ): Promise<CheckedCardsPreview> {
    const input = parseWith(previewCardsSchema, dto);
    const drafts = this.draftsInUse(input);

    const versionIds = new Set(
      input.cards.flatMap((card) =>
        card.steps.flatMap((step) =>
          // Postgres reads a UUID in either case, so compare them in one.
          step.stepTypeVersionId ? [step.stepTypeVersionId.toLowerCase()] : [],
        ),
      ),
    );
    const sources = versionIds.size + drafts.length;
    if (sources > MAX_PREVIEW_SOURCES) {
      throw new BadRequestException(
        `These cards are drawn by ${sources} step type versions and drafts, and a preview carries at most ${MAX_PREVIEW_SOURCES}. Preview fewer cards at a time`,
      );
    }

    const deck = input.deckId
      ? await this.decksDao.getDeckForUser(userId, input.deckId)
      : null;
    if (input.deckId && !deck) {
      throw new NotFoundException('Deck not found');
    }

    const versions = await this.stepTypesDao.getUsableVersions(userId, [
      ...versionIds,
    ]);
    const usable = new Set(versions.map(({ version }) => version.id));
    input.cards.forEach((card, cardIndex) =>
      card.steps.forEach((step, stepIndex) => {
        const id = step.stepTypeVersionId?.toLowerCase();
        if (id && !usable.has(id)) {
          throw new NotFoundException(
            `cards[${cardIndex}].steps[${stepIndex}]: step type version not found`,
          );
        }
      }),
    );

    const codeLength = [
      ...versions.map(({ version }) => version),
      ...drafts,
    ].reduce(
      (total, { html, css, js }) =>
        total + html.length + css.length + js.length,
      0,
    );
    if (codeLength > MAX_PREVIEW_CODE_LENGTH) {
      throw new BadRequestException(
        `The step types these cards use hold ${codeLength} characters of code together, and a preview carries at most ${MAX_PREVIEW_CODE_LENGTH}. Preview fewer cards at a time`,
      );
    }

    return {
      deck: deck && { id: deck.id, name: deck.name },
      cards: input.cards,
      versions,
      drafts,
      unusedDrafts: input.drafts.length - drafts.length,
    };
  }

  /** The drafts that steps name. Throws when a name is used twice or is not there. */
  private draftsInUse(input: PreviewCards): PreviewCards['drafts'] {
    const byName = new Map<string, PreviewCards['drafts'][number]>();
    input.drafts.forEach((draft, index) => {
      if (byName.has(draft.name)) {
        throw new BadRequestException(
          `drafts[${index}]: another draft is named ${JSON.stringify(draft.name)}`,
        );
      }
      byName.set(draft.name, draft);
    });

    const used = new Set<string>();
    input.cards.forEach((card, cardIndex) =>
      card.steps.forEach((step, stepIndex) => {
        if (step.draft === undefined) return;
        if (!byName.has(step.draft)) {
          throw new BadRequestException(
            `cards[${cardIndex}].steps[${stepIndex}]: no draft is named ${JSON.stringify(step.draft)}`,
          );
        }
        used.add(step.draft);
      }),
    );
    return input.drafts.filter((draft) => used.has(draft.name));
  }

  private async saveBatch(
    userId: string,
    deckId: string,
    cardInputs: { steps: SyncStepInput[] }[],
    key?: { userId: string; key: string; requestHash: string },
  ): Promise<CreateCardsResult> {
    return this.db.transaction(async (tx) => {
      // Hold the deck so it cannot be deleted between the check and the inserts.
      const liveDeck = await this.decksDao.getDeckForUserForShare(
        userId,
        deckId,
        tx,
      );
      if (!liveDeck) {
        throw new NotFoundException('Deck not found');
      }
      await this.assertBatchVersionsUsable(userId, cardInputs, tx);

      // Two statements for the whole batch, so the deck is held briefly. The
      // first card sent takes the largest id, which the card list shows
      // first: a batch reads in the order it was sent.
      const cardIds = await this.cardsDao.insertCards(
        { userId, deckId, templateId: null },
        cardInputs.length,
        tx,
      );
      await this.stepsDao.insertSteps(
        cardInputs.flatMap((cardInput, cardIndex) =>
          cardInput.steps.map((step, stepIndex) => ({
            stepTypeVersionId: step.stepTypeVersionId,
            label: step.label,
            data: step.data,
            cardId: cardIds[cardIndex],
            position: positionForIndex(stepIndex),
          })),
        ),
        tx,
      );

      const result = { dryRun: false, cards: cardIds.length, cardIds };
      if (key) {
        // Last, and in this transaction: recorded only if the cards were saved.
        await this.idempotencyKeysDao.insert({ ...key, response: result }, tx);
      }
      return result;
    });
  }

  /** What an earlier save under this key answered, if there was one. */
  private async earlierAnswer(key: {
    userId: string;
    key: string;
    requestHash: string;
  }): Promise<CreateCardsResult | null> {
    const recorded = await this.idempotencyKeysDao.find(key.userId, key.key);
    if (!recorded) {
      return null;
    }
    if (recorded.requestHash !== key.requestHash) {
      throw new ConflictException(
        'This idempotency key was already used for a different request',
      );
    }
    return recorded.response as unknown as CreateCardsResult;
  }

  /** A new card's steps are all new, so none may name an existing step. */
  private assertNoStepIds(cardInputs: BatchCard[]): void {
    cardInputs.forEach((card, cardIndex) =>
      card.steps.forEach((step, stepIndex) => {
        if (step.id) {
          throw new BadRequestException(
            `cards[${cardIndex}].steps[${stepIndex}]: must not carry an id on create`,
          );
        }
      }),
    );
  }

  /** Like assertStepTypeVersionsUsable, for a batch: names the first step that fails. */
  private async assertBatchVersionsUsable(
    userId: string,
    cardInputs: BatchCard[],
    db: NodePgDatabase,
  ): Promise<void> {
    const unusable = await this.unusableVersionIds(
      userId,
      cardInputs.flatMap((card) => card.steps),
      db,
    );
    if (unusable.size === 0) {
      return;
    }
    cardInputs.forEach((card, cardIndex) =>
      card.steps.forEach((step, stepIndex) => {
        if (unusable.has(step.stepTypeVersionId.toLowerCase())) {
          throw new NotFoundException(
            `cards[${cardIndex}].steps[${stepIndex}]: step type version not found`,
          );
        }
      }),
    );
  }

  async findAll(userId: string, deckId: string): Promise<CardWithSteps[]> {
    const deck = await this.decksDao.getDeckForUser(userId, deckId);
    if (!deck) {
      throw new NotFoundException('Deck not found');
    }

    const cardsList = await this.cardsDao.getCardsByDeckId(deckId, userId);
    return this.withSteps(cardsList);
  }

  /** One page of a deck's cards, newest first, with the deck and its card count. */
  async findPage(
    userId: string,
    deckId: string,
    page: CardsPageRequest,
  ): Promise<CardsPage> {
    const deck = await this.decksDao.getDeckForUser(userId, deckId);
    if (!deck) {
      throw new NotFoundException('Deck not found');
    }

    const [rows, total] = await Promise.all([
      this.cardsDao.getCardsPage(deckId, userId, page),
      this.cardsDao.countCards(deckId, userId),
    ]);
    const { items, nextCursor } = toPage(rows, page.limit);

    return { deck, cards: await this.withSteps(items), nextCursor, total };
  }

  /** Attaches each card's steps, in order, with one query for all of them. */
  private async withSteps(cardsList: Card[]): Promise<CardWithSteps[]> {
    const allSteps = await this.stepsDao.getStepsForCards(
      cardsList.map((card) => card.id),
    );

    // Steps arrive ordered by position, so each group stays in order.
    const stepsByCardId = new Map<string, Step[]>();
    for (const step of allSteps) {
      stepsByCardId.set(step.cardId, [
        ...(stepsByCardId.get(step.cardId) ?? []),
        step,
      ]);
    }

    return cardsList.map((card) => ({
      ...card,
      steps: stepsByCardId.get(card.id) ?? [],
    }));
  }

  async findOne(
    userId: string,
    deckId: string,
    cardId: string,
  ): Promise<CardWithSteps> {
    const card = await this.getOwnedCard(userId, deckId, cardId);
    const cardSteps = await this.stepsDao.getStepsForCard(cardId);

    return { ...card, steps: cardSteps };
  }

  /**
   * Replaces a card's steps with the list sent: a step sent with its id is
   * kept and changed, one without is added, and an existing step left out
   * is deleted.
   *
   * With `removeStepIds`, a step is deleted only when it is named there, and
   * leaving one out without naming it is refused. For callers that may drop
   * a step by mistake, as an AI filling in a tool call can.
   */
  async update(
    userId: string,
    deckId: string,
    cardId: string,
    dto: UpdateCardDto | undefined,
    options: { removeStepIds?: string[] } = {},
  ): Promise<CardWithSteps> {
    const stepInputs = parseWith(updateCardSchema, dto).steps;

    return this.db.transaction(async (tx) => {
      // Lock the card so a concurrent edit or review cannot interleave.
      const card = await this.cardsDao.getCardByIdForUpdate(deckId, cardId, tx);
      if (!card || card.userId !== userId) {
        throw new NotFoundException('Card not found');
      }

      const existingIds = new Set(
        (await this.stepsDao.getStepsForCard(cardId, tx)).map(
          (step) => step.id,
        ),
      );
      const foreignStep = stepInputs.find(
        (step) => step.id && !existingIds.has(step.id),
      );
      if (foreignStep) {
        throw new BadRequestException(
          `Step ${foreignStep.id} does not belong to this card`,
        );
      }

      if (options.removeStepIds) {
        assertRemovalsNamed(existingIds, stepInputs, options.removeStepIds);
      }

      await this.assertStepTypeVersionsUsable(userId, stepInputs, tx);

      const cardSteps = await this.stepsDao.syncSteps(cardId, stepInputs, tx);

      return { ...card, steps: cardSteps };
    });
  }

  async remove(userId: string, deckId: string, cardId: string): Promise<void> {
    await this.getOwnedCard(userId, deckId, cardId);

    // Soft delete: the card is hidden, but it, its steps and its review
    // history stay in the database so it can be restored.
    const deleted = await this.cardsDao.softDeleteCard(deckId, cardId);
    if (!deleted) {
      // Lost a race with another delete of the same card.
      throw new NotFoundException('Card not found');
    }
  }

  private async getOwnedCard(
    userId: string,
    deckId: string,
    cardId: string,
  ): Promise<Card> {
    const card = await this.cardsDao.getCardById(deckId, cardId);
    if (!card || card.userId !== userId) {
      throw new NotFoundException('Card not found');
    }

    return card;
  }

  /**
   * Every step must point at a version of a built-in step type or of one the
   * user owns. Another user's version and a missing one get the same answer.
   */
  private async assertStepTypeVersionsUsable(
    userId: string,
    stepInputs: { stepTypeVersionId: string }[],
    tx: NodePgDatabase,
  ): Promise<void> {
    const unusable = await this.unusableVersionIds(userId, stepInputs, tx);
    if (unusable.size > 0) {
      throw new NotFoundException('Step type version not found');
    }
  }

  /** The version ids, in lower case, that these steps name and the user may not use. */
  private async unusableVersionIds(
    userId: string,
    stepInputs: { stepTypeVersionId: string }[],
    db: NodePgDatabase,
  ): Promise<Set<string>> {
    // Postgres reads a UUID in either case, so compare them in one.
    const wanted = new Set(
      stepInputs.map((step) => step.stepTypeVersionId.toLowerCase()),
    );
    const usable = new Set(
      await this.stepTypesDao.findUsableVersionIds(userId, [...wanted], db),
    );
    return new Set([...wanted].filter((id) => !usable.has(id)));
  }

  private async resolveTemplateId(
    userId: string,
    templateId: string | null | undefined,
  ): Promise<string | null> {
    if (!templateId) {
      return null;
    }

    const template = await this.cardTemplatesDao.getTemplateForUser(
      userId,
      templateId,
    );
    if (!template) {
      throw new NotFoundException('Card template not found');
    }

    return template.id;
  }
}

/**
 * One fingerprint for one request: the deck and the cards, whatever order
 * their fields were written in and whatever case their ids were written in.
 */
function hashRequest(
  deckId: string,
  cardInputs: { steps: SyncStepInput[] }[],
): string {
  const cardsToHash = cardInputs.map((card) => ({
    steps: card.steps.map((step) => ({
      ...step,
      stepTypeVersionId: step.stepTypeVersionId.toLowerCase(),
    })),
  }));
  return createHash('sha256')
    .update(stableJson({ deckId: deckId.toLowerCase(), cards: cardsToHash }))
    .digest('hex');
}

/**
 * Checks that the steps a change leaves out are exactly the ones named for
 * removal. Ids are compared in lower case, as Postgres reads them.
 */
function assertRemovalsNamed(
  existingIds: Set<string>,
  stepInputs: { id?: string }[],
  removeStepIds: string[],
): void {
  const kept = new Set(
    stepInputs.flatMap((step) => (step.id ? [step.id.toLowerCase()] : [])),
  );
  const leftOut = [...existingIds].filter((id) => !kept.has(id));
  const named = new Set(removeStepIds.map((id) => id.toLowerCase()));

  const forgotten = leftOut.find((id) => !named.has(id));
  if (forgotten) {
    throw new BadRequestException(
      `Step ${forgotten} is not in steps. Send it with its id to keep it, or name it in removeStepIds to delete it`,
    );
  }
  const notLeftOut = removeStepIds.find(
    (id) => !leftOut.includes(id.toLowerCase()),
  );
  if (notLeftOut) {
    throw new BadRequestException(
      `removeStepIds names ${notLeftOut}, which is not a step this change leaves out`,
    );
  }
}
