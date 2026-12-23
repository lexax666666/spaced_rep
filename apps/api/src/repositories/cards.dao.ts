import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE_DB } from '../db/database.module';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { cards } from '@repo/db';
import { eq, and, asc, count, desc, isNull, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

export interface InsertCardInput {
  userId: string;
  deckId: string;
  // Omitted for a card built by hand rather than from a template.
  templateId?: string | null;
}

export interface CardsPageRequest {
  /** The id of the last card of the page before; omitted for the first page. */
  cursor?: string;
  limit: number;
}

export interface CardSchedulingPatch {
  lastReviewedAt?: Date;
  // The soonest of the card's steps' dates; null while a step is still new.
  nextReviewAt?: Date | null;
  fsrsStability?: number;
  fsrsDifficulty?: number;
  fsrsState?: 'NEW' | 'LEARNING' | 'REVIEW' | 'RELEARNING';
  fsrsStep?: number;
  fsrsLapses?: number;
  reviewCount?: number;
  lastRating?: 'AGAIN' | 'HARD' | 'GOOD' | 'EASY';
}

@Injectable()
export class CardsDao {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase) {}

  async getCardById(deckId: string, cardId: string, tx?: NodePgDatabase) {
    const db = tx ?? this.db;
    const result = await db
      .select()
      .from(cards)
      .where(
        and(
          eq(cards.id, cardId),
          eq(cards.deckId, deckId),
          isNull(cards.deletedAt),
        ),
      )
      .limit(1);

    return result[0] ?? null;
  }

  /**
   * Reads a card and locks its row until the transaction ends, so that card
   * edits and reviews of the same card run one after another.
   */
  async getCardByIdForUpdate(
    deckId: string,
    cardId: string,
    tx: NodePgDatabase,
  ) {
    const result = await tx
      .select()
      .from(cards)
      .where(
        and(
          eq(cards.id, cardId),
          eq(cards.deckId, deckId),
          isNull(cards.deletedAt),
        ),
      )
      .limit(1)
      .for('update');

    return result[0] ?? null;
  }

  async updateCardScheduling(
    cardId: string,
    patch: CardSchedulingPatch,
    tx?: NodePgDatabase,
  ) {
    const db = tx ?? this.db;
    const result = await db
      .update(cards)
      .set(patch)
      .where(and(eq(cards.id, cardId), isNull(cards.deletedAt)))
      .returning();

    return result[0];
  }

  async insertCard(data: InsertCardInput, tx?: NodePgDatabase) {
    const db = tx ?? this.db;
    const result = await db
      .insert(cards)
      .values({
        userId: data.userId,
        deckId: data.deckId,
        templateId: data.templateId ?? null,
      })
      .returning();

    return result[0];
  }

  /**
   * Inserts `count` empty cards into a deck with one statement and returns
   * their ids, largest first. Ids are UUID v7, so that is the order the card
   * list shows cards made at the same instant: newest first, then by id.
   */
  async insertCards(
    data: InsertCardInput,
    count: number,
    tx: NodePgDatabase,
  ): Promise<string[]> {
    if (count === 0) return [];

    const rows = await tx
      .insert(cards)
      .values(
        Array.from({ length: count }, () => ({
          userId: data.userId,
          deckId: data.deckId,
          templateId: data.templateId ?? null,
        })),
      )
      .returning({ id: cards.id });

    return rows.map((row) => row.id).sort((a, b) => (a < b ? 1 : -1));
  }

  async getCardsByDeckId(deckId: string, userId: string) {
    return this.db
      .select()
      .from(cards)
      .where(
        and(
          eq(cards.deckId, deckId),
          eq(cards.userId, userId),
          isNull(cards.deletedAt),
        ),
      )
      .orderBy(desc(cards.createdAt));
  }

  /**
   * One page of a deck's cards, newest first, plus one extra row when there
   * are more (see toPage in common/pagination.ts).
   *
   * Cards are ordered by when they were made, then by id, so two cards made
   * in the same instant still have a fixed order. The cursor is a card's id;
   * the page continues after the place that card holds in that order, also
   * when that card has since been deleted. A cursor that is not a card of
   * this deck and user gives an empty page.
   */
  async getCardsPage(
    deckId: string,
    userId: string,
    { cursor, limit }: CardsPageRequest,
  ) {
    return this.db
      .select()
      .from(cards)
      .where(
        and(
          eq(cards.deckId, deckId),
          eq(cards.userId, userId),
          isNull(cards.deletedAt),
          cursor ? this.afterCard(deckId, userId, cursor) : undefined,
        ),
      )
      .orderBy(desc(cards.createdAt), desc(cards.id))
      .limit(limit + 1);
  }

  /**
   * "Comes after this card, newest first": compares the time, then the id.
   * The card is looked up in the same deck and for the same user, deleted or
   * not, so another user's card id places nothing.
   */
  private afterCard(deckId: string, userId: string, cardId: string) {
    const cursorCard = alias(cards, 'cursor_card');
    const place = this.db
      .select({ createdAt: cursorCard.createdAt, id: cursorCard.id })
      .from(cursorCard)
      .where(
        and(
          eq(cursorCard.id, cardId),
          eq(cursorCard.deckId, deckId),
          eq(cursorCard.userId, userId),
        ),
      );

    return sql`(${cards.createdAt}, ${cards.id}) < (${place})`;
  }

  /** How many live cards a deck has. */
  async countCards(deckId: string, userId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(cards)
      .where(
        and(
          eq(cards.deckId, deckId),
          eq(cards.userId, userId),
          isNull(cards.deletedAt),
        ),
      );

    return row.total;
  }

  /**
   * A user's live cards with something to ask at `now`: those whose date has
   * come, and those with an empty date, which hold a step nobody has reviewed.
   */
  private dueFor(userId: string, now: Date) {
    return and(
      eq(cards.userId, userId),
      isNull(cards.deletedAt),
      or(isNull(cards.nextReviewAt), lte(cards.nextReviewAt, now)),
    );
  }

  /** The same, within one deck. */
  private dueIn(deckId: string, userId: string, now: Date) {
    return and(eq(cards.deckId, deckId), this.dueFor(userId, now));
  }

  /**
   * The cards of a deck that are due at `now`, at most `limit`: the longest
   * overdue first, then the never-reviewed ones, oldest first.
   */
  async getDueCards(deckId: string, userId: string, now: Date, limit: number) {
    return (
      this.db
        .select()
        .from(cards)
        .where(this.dueIn(deckId, userId, now))
        // Postgres sorts empty dates last when ascending. Among equals, the
        // card made first. Cards saved in one batch share their time, and
        // insertCards gives the first of them the largest id, so id
        // descending keeps a batch in the order it was written.
        .orderBy(asc(cards.nextReviewAt), asc(cards.createdAt), desc(cards.id))
        .limit(limit)
    );
  }

  /** How many cards of a deck are due at `now`. */
  async countDueCards(
    deckId: string,
    userId: string,
    now: Date,
  ): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(cards)
      .where(this.dueIn(deckId, userId, now));

    return row.total;
  }

  /**
   * How many cards of each of a user's decks are due at `now`. A deck with
   * none is not in the map.
   */
  async countDueCardsByDeck(
    userId: string,
    now: Date,
  ): Promise<Map<string, number>> {
    const rows = await this.db
      .select({ deckId: cards.deckId, total: count() })
      .from(cards)
      .where(this.dueFor(userId, now))
      .groupBy(cards.deckId);

    return new Map(rows.map((row) => [row.deckId, row.total]));
  }

  /**
   * Soft-deletes a card by stamping deleted_at. The row, its steps and its
   * review history stay. Returns false if there was no such live card.
   */
  async softDeleteCard(
    deckId: string,
    cardId: string,
    tx?: NodePgDatabase,
    deletedAt: Date = new Date(),
  ): Promise<boolean> {
    const db = tx ?? this.db;
    const result = await db
      .update(cards)
      .set({ deletedAt })
      .where(
        and(
          eq(cards.id, cardId),
          eq(cards.deckId, deckId),
          isNull(cards.deletedAt),
        ),
      )
      .returning({ id: cards.id });

    return result.length > 0;
  }
}
