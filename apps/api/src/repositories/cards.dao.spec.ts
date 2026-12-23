import { Test, TestingModule } from '@nestjs/testing';
import { CardsDao } from './cards.dao';
import { DRIZZLE_DB } from '../db/database.module';
import { getTestDatabase, clearAllTables } from '../test/test-helpers';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { users, decks, cards, cardTemplates } from '@repo/db';
import { eq } from 'drizzle-orm';

describe('CardsDao', () => {
  let dao: CardsDao;
  let db: NodePgDatabase;
  let testUserId: string;
  let testDeckId: string;

  beforeAll(() => {
    db = getTestDatabase();
  });

  beforeEach(async () => {
    // Clear all tables before each test
    await clearAllTables(db);

    // Create a test user
    const userResult = await db
      .insert(users)
      .values({
        email: 'test@example.com',
        name: 'Test User',
      })
      .returning();
    testUserId = userResult[0].id;

    // Create a test deck
    const deckResult = await db
      .insert(decks)
      .values({
        userId: testUserId,
        name: 'Test Deck',
        description: 'A test deck for card tests',
        newCardsPerDay: 20,
        reviewCardsPerDay: 100,
      })
      .returning();
    testDeckId = deckResult[0].id;

    // Create testing module with test database
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CardsDao,
        {
          provide: DRIZZLE_DB,
          useValue: db,
        },
      ],
    }).compile();

    dao = module.get<CardsDao>(CardsDao);
  });

  describe('insertCard', () => {
    it('should create a new card without a template', async () => {
      const result = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      expect(result).toBeDefined();
      expect(result.id).toBeDefined();
      expect(result.userId).toBe(testUserId);
      expect(result.deckId).toBe(testDeckId);
      expect(result.templateId).toBeNull();
      expect(result.fsrsState).toBe('NEW');
      expect(result.fsrsStability).toBe(0);
      expect(result.fsrsDifficulty).toBe(0);
      expect(result.reviewCount).toBe(0);
    });

    it('should create a new card that references a template', async () => {
      const [template] = await db
        .insert(cardTemplates)
        .values({ name: 'Vocabulary' })
        .returning();

      const result = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
        templateId: template.id,
      });

      expect(result.templateId).toBe(template.id);
    });

    it('should store timestamps with a time zone', async () => {
      const nextReviewAt = new Date('2026-03-01T12:00:00.000Z');
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      await dao.updateCardScheduling(created.id, { nextReviewAt });

      const result = await dao.getCardById(testDeckId, created.id);
      expect(result?.nextReviewAt).toEqual(nextReviewAt);
    });
  });

  describe('getCardById', () => {
    it('should return card when it exists for the deck', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      const result = await dao.getCardById(testDeckId, created.id);

      expect(result).toBeDefined();
      expect(result?.id).toBe(created.id);
      expect(result?.deckId).toBe(testDeckId);
      expect(result?.userId).toBe(testUserId);
    });

    it('should return null when card does not exist', async () => {
      const result = await dao.getCardById(
        testDeckId,
        '00000000-0000-0000-0000-000000000000',
      );

      expect(result).toBeNull();
    });

    it('should return null when card exists but belongs to different deck', async () => {
      // Create another deck
      const otherDeck = await db
        .insert(decks)
        .values({
          userId: testUserId,
          name: 'Other Deck',
          newCardsPerDay: 10,
          reviewCardsPerDay: 50,
        })
        .returning();

      // Create card in first deck
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      // Try to get it with wrong deck ID
      const result = await dao.getCardById(otherDeck[0].id, created.id);

      expect(result).toBeNull();
    });
  });

  describe('getCardsByDeckId', () => {
    it('should return all cards for a deck ordered by createdAt desc', async () => {
      const first = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });
      const second = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      const result = await dao.getCardsByDeckId(testDeckId, testUserId);

      expect(result).toHaveLength(2);
      // Ordered by createdAt desc, so the second inserted card comes first
      expect(result[0].id).toBe(second.id);
      expect(result[1].id).toBe(first.id);
    });

    it('should return empty array when deck has no cards', async () => {
      const result = await dao.getCardsByDeckId(testDeckId, testUserId);

      expect(result).toEqual([]);
    });

    it('should not return cards from other decks', async () => {
      // Create another deck
      const otherDeck = await db
        .insert(decks)
        .values({
          userId: testUserId,
          name: 'Other Deck',
          newCardsPerDay: 10,
          reviewCardsPerDay: 50,
        })
        .returning();

      await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });
      await dao.insertCard({
        userId: testUserId,
        deckId: otherDeck[0].id,
      });

      const result = await dao.getCardsByDeckId(testDeckId, testUserId);

      expect(result).toHaveLength(1);
      expect(result[0].deckId).toBe(testDeckId);
    });
  });

  describe('softDeleteCard', () => {
    it('should delete card and return true', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      const result = await dao.softDeleteCard(testDeckId, created.id);

      expect(result).toBe(true);

      // Verify it's gone
      const found = await dao.getCardById(testDeckId, created.id);
      expect(found).toBeNull();
    });

    it('should keep the row and stamp deleted_at', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      await dao.softDeleteCard(testDeckId, created.id);

      const rows = await db
        .select()
        .from(cards)
        .where(eq(cards.id, created.id));
      expect(rows).toHaveLength(1);
      expect(rows[0].deletedAt).toBeInstanceOf(Date);
    });

    it('should hide the card from deck listings', async () => {
      const kept = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });
      const deleted = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      await dao.softDeleteCard(testDeckId, deleted.id);

      const result = await dao.getCardsByDeckId(testDeckId, testUserId);
      expect(result.map((card) => card.id)).toEqual([kept.id]);
    });

    it('should return false when the card is already deleted', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });
      await dao.softDeleteCard(testDeckId, created.id);

      expect(await dao.softDeleteCard(testDeckId, created.id)).toBe(false);
    });

    it('should return false when card does not exist', async () => {
      const result = await dao.softDeleteCard(
        testDeckId,
        '00000000-0000-0000-0000-000000000000',
      );

      expect(result).toBe(false);
    });

    it('should return false when card belongs to different deck', async () => {
      // Create another deck
      const otherDeck = await db
        .insert(decks)
        .values({
          userId: testUserId,
          name: 'Other Deck',
          newCardsPerDay: 10,
          reviewCardsPerDay: 50,
        })
        .returning();

      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      // Try to delete with wrong deck ID
      const result = await dao.softDeleteCard(otherDeck[0].id, created.id);

      expect(result).toBe(false);

      // Verify it still exists
      const found = await dao.getCardById(testDeckId, created.id);
      expect(found).toBeDefined();
    });
  });

  describe('updateCardScheduling - deleted cards', () => {
    it('should leave a deleted card untouched', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });
      await dao.softDeleteCard(testDeckId, created.id);

      const result = await dao.updateCardScheduling(created.id, {
        reviewCount: 9,
      });

      expect(result).toBeUndefined();
      const [row] = await db
        .select()
        .from(cards)
        .where(eq(cards.id, created.id));
      expect(row.reviewCount).toBe(0);
    });
  });

  describe('updateCardScheduling', () => {
    it('should update card scheduling fields', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      const now = new Date();
      const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);

      const result = await dao.updateCardScheduling(
        created.id,
        {
          lastReviewedAt: now,
          nextReviewAt: tomorrow,
          fsrsStability: 5.5,
          fsrsDifficulty: 3.2,
          fsrsState: 'REVIEW',
          fsrsStep: 2,
          fsrsLapses: 1,
          reviewCount: 3,
          lastRating: 'GOOD',
        },
        db,
      );

      expect(result).toBeDefined();
      expect(result.id).toBe(created.id);
      expect(result.lastReviewedAt).toEqual(now);
      expect(result.nextReviewAt).toEqual(tomorrow);
      expect(result.fsrsStability).toBe(5.5);
      expect(result.fsrsDifficulty).toBe(3.2);
      expect(result.fsrsState).toBe('REVIEW');
      expect(result.fsrsStep).toBe(2);
      expect(result.fsrsLapses).toBe(1);
      expect(result.reviewCount).toBe(3);
      expect(result.lastRating).toBe('GOOD');
    });

    it('should allow partial updates', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      // Only update a few fields
      const result = await dao.updateCardScheduling(
        created.id,
        {
          fsrsStability: 2.5,
          reviewCount: 1,
        },
        db,
      );

      expect(result.fsrsStability).toBe(2.5);
      expect(result.reviewCount).toBe(1);
      // Other fields should remain at their defaults
      expect(result.fsrsState).toBe('NEW');
      expect(result.fsrsLapses).toBe(0);
    });

    it('should update state transitions correctly', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      // Move from NEW to LEARNING
      const learning = await dao.updateCardScheduling(
        created.id,
        {
          fsrsState: 'LEARNING',
          fsrsStep: 1,
        },
        db,
      );
      expect(learning.fsrsState).toBe('LEARNING');
      expect(learning.fsrsStep).toBe(1);

      // Move from LEARNING to REVIEW
      const review = await dao.updateCardScheduling(
        created.id,
        {
          fsrsState: 'REVIEW',
          fsrsStability: 10.0,
          fsrsDifficulty: 5.0,
        },
        db,
      );
      expect(review.fsrsState).toBe('REVIEW');
      expect(review.fsrsStability).toBe(10.0);
      expect(review.fsrsDifficulty).toBe(5.0);
    });

    it('should update lastRating correctly', async () => {
      const created = await dao.insertCard({
        userId: testUserId,
        deckId: testDeckId,
      });

      const ratings: Array<'AGAIN' | 'HARD' | 'GOOD' | 'EASY'> = [
        'AGAIN',
        'HARD',
        'GOOD',
        'EASY',
      ];

      for (const rating of ratings) {
        const result = await dao.updateCardScheduling(
          created.id,
          {
            lastRating: rating,
          },
          db,
        );
        expect(result.lastRating).toBe(rating);
      }
    });
  });

  describe('getCardsPage and countCards', () => {
    // Five cards, one minute apart; the last two share a time, so only their
    // ids tell them apart.
    const minutesAfterNoon = [0, 1, 2, 3, 3];
    let newestFirst: string[];

    beforeEach(async () => {
      const inserted = await db
        .insert(cards)
        .values(
          minutesAfterNoon.map((minute) => ({
            userId: testUserId,
            deckId: testDeckId,
            createdAt: new Date(Date.UTC(2026, 0, 1, 12, minute)),
          })),
        )
        .returning();
      newestFirst = [...inserted]
        .sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() ||
            (a.id < b.id ? 1 : -1),
        )
        .map((card) => card.id);
    });

    const idsOf = (rows: { id: string }[]) => rows.map((row) => row.id);

    it('should return the newest cards first, and one more than the limit', async () => {
      const rows = await dao.getCardsPage(testDeckId, testUserId, { limit: 2 });

      expect(idsOf(rows)).toEqual(newestFirst.slice(0, 3));
    });

    it('should continue after the cursor, also between two cards made at the same time', async () => {
      const rows = await dao.getCardsPage(testDeckId, testUserId, {
        cursor: newestFirst[0],
        limit: 2,
      });

      expect(idsOf(rows)).toEqual(newestFirst.slice(1, 4));
    });

    it('should return what is left on the last page', async () => {
      const rows = await dao.getCardsPage(testDeckId, testUserId, {
        cursor: newestFirst[3],
        limit: 2,
      });

      expect(idsOf(rows)).toEqual([newestFirst[4]]);
    });

    it('should skip deleted cards, other decks and other users', async () => {
      await dao.softDeleteCard(testDeckId, newestFirst[0]);
      const [otherDeck] = await db
        .insert(decks)
        .values({
          userId: testUserId,
          name: 'Other',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
        })
        .returning();
      await dao.insertCard({ userId: testUserId, deckId: otherDeck.id });
      const [otherUser] = await db
        .insert(users)
        .values({ email: 'other@example.com' })
        .returning();

      const rows = await dao.getCardsPage(testDeckId, testUserId, {
        limit: 10,
      });

      expect(idsOf(rows)).toEqual(newestFirst.slice(1));
      expect(await dao.countCards(testDeckId, testUserId)).toBe(4);
      expect(
        await dao.getCardsPage(testDeckId, otherUser.id, { limit: 10 }),
      ).toEqual([]);
      expect(await dao.countCards(testDeckId, otherUser.id)).toBe(0);
    });

    it('should continue after a cursor card that has since been deleted', async () => {
      await dao.softDeleteCard(testDeckId, newestFirst[1]);

      const rows = await dao.getCardsPage(testDeckId, testUserId, {
        cursor: newestFirst[1],
        limit: 2,
      });

      expect(idsOf(rows)).toEqual(newestFirst.slice(2, 5));
    });

    it('should return nothing for a cursor that is not a card of this deck and user', async () => {
      const [otherUser] = await db
        .insert(users)
        .values({ email: 'cursor-owner@example.com' })
        .returning();
      const [othersDeck] = await db
        .insert(decks)
        .values({
          userId: otherUser.id,
          name: 'Theirs',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
        })
        .returning();
      // Newer than every card of the deck, so a page after it would hold them all.
      const [othersCard] = await db
        .insert(cards)
        .values({ userId: otherUser.id, deckId: othersDeck.id })
        .returning();

      for (const cursor of [
        '00000000-0000-7000-8000-000000000000',
        othersCard.id,
      ]) {
        const rows = await dao.getCardsPage(testDeckId, testUserId, {
          cursor,
          limit: 2,
        });
        expect(rows).toEqual([]);
      }
    });
  });

  describe('getDueCards and countDueCards', () => {
    const NOW = new Date('2026-01-10T12:00:00Z');
    const hoursFromNow = (hours: number) =>
      new Date(NOW.getTime() + hours * 60 * 60 * 1000);

    const insertCardDue = async (
      nextReviewAt: Date | null,
      values: Partial<typeof cards.$inferInsert> = {},
    ) => {
      const [card] = await db
        .insert(cards)
        .values({
          userId: testUserId,
          deckId: testDeckId,
          nextReviewAt,
          ...values,
        })
        .returning();
      return card;
    };

    it('should return cards whose date has come and cards never reviewed', async () => {
      const overdue = await insertCardDue(hoursFromNow(-5));
      const dueNow = await insertCardDue(NOW);
      const fresh = await insertCardDue(null);
      await insertCardDue(hoursFromNow(1));

      const due = await dao.getDueCards(testDeckId, testUserId, NOW, 10);

      expect(due.map((card) => card.id)).toEqual([
        overdue.id,
        dueNow.id,
        fresh.id,
      ]);
      expect(await dao.countDueCards(testDeckId, testUserId, NOW)).toBe(3);
    });

    it('should put the longest overdue first and never-reviewed cards last, oldest first', async () => {
      const firstNew = await insertCardDue(null);
      const secondNew = await insertCardDue(null);
      const slightlyLate = await insertCardDue(hoursFromNow(-1));
      const veryLate = await insertCardDue(hoursFromNow(-48));

      const due = await dao.getDueCards(testDeckId, testUserId, NOW, 10);

      expect(due.map((card) => card.id)).toEqual([
        veryLate.id,
        slightlyLate.id,
        firstNew.id,
        secondNew.id,
      ]);
    });

    it('should keep cards saved in one batch in the order they were written', async () => {
      const batch = await db.transaction((tx) =>
        dao.insertCards({ userId: testUserId, deckId: testDeckId }, 3, tx),
      );

      const due = await dao.getDueCards(testDeckId, testUserId, NOW, 10);

      expect(due.map((card) => card.id)).toEqual(batch);
    });

    it('should return no more than the limit, and still count them all', async () => {
      await insertCardDue(hoursFromNow(-3));
      await insertCardDue(hoursFromNow(-2));
      await insertCardDue(hoursFromNow(-1));

      const due = await dao.getDueCards(testDeckId, testUserId, NOW, 2);

      expect(due).toHaveLength(2);
      expect(await dao.countDueCards(testDeckId, testUserId, NOW)).toBe(3);
    });

    it('should leave out deleted cards, other decks and other users', async () => {
      const [otherDeck] = await db
        .insert(decks)
        .values({
          userId: testUserId,
          name: 'Other deck',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
        })
        .returning();
      const [otherUser] = await db
        .insert(users)
        .values({ email: 'other@example.com', name: 'Other User' })
        .returning();
      const mine = await insertCardDue(null);
      await insertCardDue(null, { deletedAt: NOW });
      await insertCardDue(null, { deckId: otherDeck.id });

      expect(
        (await dao.getDueCards(testDeckId, testUserId, NOW, 10)).map(
          (card) => card.id,
        ),
      ).toEqual([mine.id]);
      expect(await dao.countDueCards(testDeckId, testUserId, NOW)).toBe(1);
      expect(await dao.getDueCards(testDeckId, otherUser.id, NOW, 10)).toEqual(
        [],
      );
      expect(await dao.countDueCards(testDeckId, otherUser.id, NOW)).toBe(0);
    });

    it('should return nothing for a deck with nothing due', async () => {
      await insertCardDue(hoursFromNow(24));

      expect(await dao.getDueCards(testDeckId, testUserId, NOW, 10)).toEqual(
        [],
      );
      expect(await dao.countDueCards(testDeckId, testUserId, NOW)).toBe(0);
    });
  });

  describe('countDueCardsByDeck', () => {
    const NOW = new Date('2026-01-10T12:00:00Z');
    const HOUR = 60 * 60 * 1000;

    const insertDeck = async (name: string, userId = testUserId) => {
      const [deck] = await db
        .insert(decks)
        .values({ userId, name, newCardsPerDay: 20, reviewCardsPerDay: 100 })
        .returning();
      return deck.id;
    };
    const insertCardDue = (
      deckId: string,
      nextReviewAt: Date | null,
      values: Partial<typeof cards.$inferInsert> = {},
    ) =>
      db
        .insert(cards)
        .values({ userId: testUserId, deckId, nextReviewAt, ...values });

    it('should count the due cards of each deck, and leave out a deck with none', async () => {
      const spanish = await insertDeck('Spanish');
      const chess = await insertDeck('Chess');
      const quiet = await insertDeck('Quiet');
      await insertCardDue(spanish, null);
      await insertCardDue(spanish, new Date(NOW.getTime() - HOUR));
      await insertCardDue(spanish, new Date(NOW.getTime() + HOUR));
      await insertCardDue(chess, NOW);
      await insertCardDue(quiet, new Date(NOW.getTime() + HOUR));

      const counts = await dao.countDueCardsByDeck(testUserId, NOW);

      expect(counts).toEqual(
        new Map([
          [spanish, 2],
          [chess, 1],
        ]),
      );
    });

    it("should not count deleted cards or another user's cards", async () => {
      const [otherUser] = await db
        .insert(users)
        .values({ email: 'other@example.com', name: 'Other User' })
        .returning();
      const theirs = await insertDeck('Theirs', otherUser.id);
      await insertCardDue(testDeckId, null);
      await insertCardDue(testDeckId, null, { deletedAt: NOW });
      await insertCardDue(theirs, null, { userId: otherUser.id });

      expect(await dao.countDueCardsByDeck(testUserId, NOW)).toEqual(
        new Map([[testDeckId, 1]]),
      );
    });

    it('should return an empty map when nothing is due', async () => {
      expect(await dao.countDueCardsByDeck(testUserId, NOW)).toEqual(new Map());
    });
  });
});
