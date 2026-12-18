import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { CardsService } from './cards.service';
import { CardsDao } from '../repositories/cards.dao';
import { StepsDao } from '../repositories/steps.dao';
import { CardTemplatesDao } from '../repositories/card-templates.dao';
import { DecksDao } from '../repositories/decks.dao';
import { IdempotencyKeysDao } from '../repositories/idempotency-keys.dao';
import { StepTypesDao } from '../repositories/step-types.dao';
import { DRIZZLE_DB } from '../db/database.module';
import {
  getTestDatabase,
  clearAllTables,
  insertStepTypeVersion,
} from '../test/test-helpers';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  users,
  decks,
  cards,
  cardTemplates,
  steps,
  stepTypeVersions,
  reviewLogs,
} from '@repo/db';
import { and, eq, isNull } from 'drizzle-orm';
import {
  MAX_CARDS_PER_BATCH,
  MAX_PREVIEW_CODE_LENGTH,
  MAX_PREVIEW_DRAFTS,
  MAX_PREVIEW_SOURCES,
} from './cards.dto';

describe('CardsService', () => {
  let service: CardsService;
  let db: NodePgDatabase;
  let testUserId: string;
  let testDeckId: string;
  // Versions of two built-in step types.
  let versionId: string;
  let otherVersionId: string;

  beforeAll(() => {
    db = getTestDatabase();
  });

  beforeEach(async () => {
    await clearAllTables(db);
    versionId = await insertStepTypeVersion(db, { name: 'FLASH_CARD_GENERAL' });
    otherVersionId = await insertStepTypeVersion(db, { name: 'CHESS' });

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
        newCardsPerDay: 20,
        reviewCardsPerDay: 100,
      })
      .returning();
    testDeckId = deckResult[0].id;

    // Create testing module with test database
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CardsService,
        CardsDao,
        StepsDao,
        CardTemplatesDao,
        StepTypesDao,
        DecksDao,
        IdempotencyKeysDao,
        { provide: DRIZZLE_DB, useValue: db },
      ],
    }).compile();

    service = module.get<CardsService>(CardsService);
  });

  describe('create', () => {
    it('should create a card with steps and return card+steps', async () => {
      const result = await service.create(testUserId, testDeckId, {
        steps: [
          {
            stepTypeVersionId: versionId,
            label: 'Front',
            data: { text: 'Hello' },
          },
          {
            stepTypeVersionId: versionId,
            label: 'Back',
            data: { text: 'World' },
          },
        ],
      });

      expect(result).toBeDefined();
      expect(result.id).toBeDefined();
      expect(result.userId).toBe(testUserId);
      expect(result.deckId).toBe(testDeckId);
      expect(result.templateId).toBeNull();
      expect(result.steps).toHaveLength(2);
      expect(result.steps[0].label).toBe('Front');
      expect(result.steps[0].data).toEqual({ text: 'Hello' });
      expect(result.steps[1].label).toBe('Back');
      expect(result.steps[1].data).toEqual({ text: 'World' });
    });

    it('should throw NotFoundException when deck does not exist', async () => {
      await expect(
        service.create(testUserId, '00000000-0000-0000-0000-000000000000', {
          steps: [
            {
              stepTypeVersionId: versionId,
              label: 'Front',
              data: { text: 'Hello' },
            },
          ],
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findAll', () => {
    it('should return all cards with their steps', async () => {
      await service.create(testUserId, testDeckId, {
        steps: [
          {
            stepTypeVersionId: versionId,
            label: 'Front',
            data: { text: 'Card 1' },
          },
        ],
      });
      await service.create(testUserId, testDeckId, {
        steps: [
          {
            stepTypeVersionId: otherVersionId,
            label: 'Position',
            data: { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR' },
          },
        ],
      });

      const result = await service.findAll(testUserId, testDeckId);

      expect(result).toHaveLength(2);
      // Each card should have its steps attached
      expect(result[0].steps).toBeDefined();
      expect(result[0].steps.length).toBeGreaterThanOrEqual(1);
      expect(result[1].steps).toBeDefined();
      expect(result[1].steps.length).toBeGreaterThanOrEqual(1);
    });

    it('should return empty array when deck has no cards', async () => {
      const result = await service.findAll(testUserId, testDeckId);

      expect(result).toEqual([]);
    });

    it('should throw NotFoundException when deck does not exist', async () => {
      await expect(
        service.findAll(testUserId, '00000000-0000-0000-0000-000000000000'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findPage', () => {
    const flashcard = (front: string) => ({
      steps: [
        {
          stepTypeVersionId: '',
          label: 'Flashcard',
          data: { front, back: 'back' },
        },
      ],
    });

    // Three cards; returns their ids newest first.
    const createThreeCards = async (): Promise<string[]> => {
      const ids: string[] = [];
      for (const front of ['one', 'two', 'three']) {
        const dto = flashcard(front);
        dto.steps[0].stepTypeVersionId = versionId;
        ids.unshift((await service.create(testUserId, testDeckId, dto)).id);
      }
      return ids;
    };

    it('should return the deck, a page of cards with their steps, the cursor and the total', async () => {
      const newestFirst = await createThreeCards();

      const page = await service.findPage(testUserId, testDeckId, { limit: 2 });

      expect(page.deck.id).toBe(testDeckId);
      expect(page.cards.map((card) => card.id)).toEqual(newestFirst.slice(0, 2));
      expect(page.cards[0].steps[0].data).toEqual({ front: 'three', back: 'back' });
      expect(page.nextCursor).toBe(newestFirst[1]);
      expect(page.total).toBe(3);
    });

    it('should end with a page that has no cursor', async () => {
      const newestFirst = await createThreeCards();

      const page = await service.findPage(testUserId, testDeckId, {
        cursor: newestFirst[1],
        limit: 2,
      });

      expect(page.cards.map((card) => card.id)).toEqual([newestFirst[2]]);
      expect(page.nextCursor).toBeNull();
      expect(page.total).toBe(3);
    });

    it('should return an empty page for a deck with no cards', async () => {
      const page = await service.findPage(testUserId, testDeckId, { limit: 2 });

      expect(page).toMatchObject({ cards: [], nextCursor: null, total: 0 });
    });

    it("should throw NotFoundException for another user's deck", async () => {
      const [other] = await db
        .insert(users)
        .values({ email: 'other-page@example.com' })
        .returning();

      await expect(
        service.findPage(other.id, testDeckId, { limit: 2 }),
      ).rejects.toThrow(new NotFoundException('Deck not found'));
    });
  });

  describe('createMany', () => {
    const MISSING_VERSION = '00000000-0000-7000-8000-000000000000';

    const flashcards = (count: number, stepTypeVersionId = versionId) =>
      Array.from({ length: count }, (_, index) => ({
        steps: [
          {
            stepTypeVersionId,
            label: 'Flashcard',
            data: { front: `front ${index + 1}`, back: `back ${index + 1}` },
          },
        ],
      }));

    const cardCount = async (): Promise<number> =>
      (await db.select().from(cards).where(eq(cards.deckId, testDeckId))).length;

    it('should save every card with its steps and return their ids in order', async () => {
      const result = await service.createMany(testUserId, testDeckId, {
        cards: flashcards(3),
      });

      expect(result).toEqual({
        dryRun: false,
        cards: 3,
        cardIds: [expect.any(String), expect.any(String), expect.any(String)],
      });
      const second = await service.findOne(testUserId, testDeckId, result.cardIds[1]);
      expect(second.steps.map((step) => step.data)).toEqual([
        { front: 'front 2', back: 'back 2' },
      ]);
    });

    it('should list a batch in the order it was sent', async () => {
      const result = await service.createMany(testUserId, testDeckId, {
        cards: flashcards(5),
      });

      const page = await service.findPage(testUserId, testDeckId, { limit: 10 });

      expect(page.cards.map((card) => card.id)).toEqual(result.cardIds);
      expect(
        page.cards.map((card) => (card.steps[0].data as { front: string }).front),
      ).toEqual(['front 1', 'front 2', 'front 3', 'front 4', 'front 5']);
    });

    it('should save the largest batch and refuse one card more', async () => {
      const full = await service.createMany(testUserId, testDeckId, {
        cards: flashcards(MAX_CARDS_PER_BATCH),
      });
      expect(full.cards).toBe(MAX_CARDS_PER_BATCH);

      await expect(
        service.createMany(testUserId, testDeckId, {
          cards: flashcards(MAX_CARDS_PER_BATCH + 1),
        }),
      ).rejects.toThrow(BadRequestException);
      expect(await cardCount()).toBe(MAX_CARDS_PER_BATCH);
    });

    it('should save nothing when one card is wrong, and say which', async () => {
      const batch = flashcards(5);
      batch[3] = flashcards(1, MISSING_VERSION)[0];

      await expect(
        service.createMany(testUserId, testDeckId, { cards: batch }),
      ).rejects.toThrow(
        new NotFoundException('cards[3].steps[0]: step type version not found'),
      );
      expect(await cardCount()).toBe(0);
    });

    it('should refuse an empty batch, a card with no steps, and a step with an id', async () => {
      await expect(
        service.createMany(testUserId, testDeckId, { cards: [] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createMany(testUserId, testDeckId, { cards: [{ steps: [] }] }),
      ).rejects.toThrow(BadRequestException);

      const withId = flashcards(1);
      Object.assign(withId[0].steps[0], { id: MISSING_VERSION });
      await expect(
        service.createMany(testUserId, testDeckId, { cards: withId }),
      ).rejects.toThrow('cards[0].steps[0]: must not carry an id on create');
      expect(await cardCount()).toBe(0);
    });

    it("should throw NotFoundException for another user's deck", async () => {
      const [other] = await db
        .insert(users)
        .values({ email: 'other-batch@example.com' })
        .returning();

      await expect(
        service.createMany(other.id, testDeckId, { cards: flashcards(1) }),
      ).rejects.toThrow(new NotFoundException('Deck not found'));
    });

    describe('dry run', () => {
      it('should check everything and save nothing', async () => {
        const result = await service.createMany(testUserId, testDeckId, {
          cards: flashcards(4),
          dryRun: true,
        });

        expect(result).toEqual({ dryRun: true, cards: 4, cardIds: [] });
        expect(await cardCount()).toBe(0);
      });

      it('should report the same problems a save would', async () => {
        await expect(
          service.createMany(testUserId, testDeckId, {
            cards: flashcards(1, MISSING_VERSION),
            dryRun: true,
          }),
        ).rejects.toThrow('cards[0].steps[0]: step type version not found');
      });

      it('should not use up an idempotency key', async () => {
        await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(1), dryRun: true },
          'key-1',
        );

        const result = await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(1) },
          'key-1',
        );

        expect(result.cards).toBe(1);
        expect(await cardCount()).toBe(1);
      });
    });

    describe('idempotency key', () => {
      it('should save once and answer a retry with the first result', async () => {
        const first = await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(2) },
          'key-1',
        );
        const retry = await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(2) },
          'key-1',
        );

        expect(retry).toEqual(first);
        expect(await cardCount()).toBe(2);
      });

      it('should treat the same cards with their fields in another order as the same request', async () => {
        const first = await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(1) },
          'key-1',
        );
        const reordered = [
          {
            steps: [
              {
                data: { back: 'back 1', front: 'front 1' },
                label: 'Flashcard',
                stepTypeVersionId: versionId,
              },
            ],
          },
        ];

        const retry = await service.createMany(
          testUserId,
          testDeckId,
          { cards: reordered },
          'key-1',
        );

        expect(retry).toEqual(first);
      });

      it('should refuse the same key with different cards', async () => {
        await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(2) },
          'key-1',
        );

        await expect(
          service.createMany(
            testUserId,
            testDeckId,
            { cards: flashcards(3) },
            'key-1',
          ),
        ).rejects.toThrow(ConflictException);
        expect(await cardCount()).toBe(2);
      });

      it('should let a key be used again after a save that failed', async () => {
        await expect(
          service.createMany(
            testUserId,
            testDeckId,
            { cards: flashcards(1, MISSING_VERSION) },
            'key-1',
          ),
        ).rejects.toThrow(NotFoundException);

        const result = await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(1) },
          'key-1',
        );

        expect(result.cards).toBe(1);
      });

      it('should save once when the same request arrives twice at the same time', async () => {
        const [first, second] = await Promise.all([
          service.createMany(testUserId, testDeckId, { cards: flashcards(2) }, 'key-1'),
          service.createMany(testUserId, testDeckId, { cards: flashcards(2) }, 'key-1'),
        ]);

        expect(second).toEqual(first);
        expect(await cardCount()).toBe(2);
      });

      it('should refuse a key that is empty, too long or not storable, also on a dry run', async () => {
        for (const key of ['', 'k'.repeat(201), 'a\u0000b']) {
          for (const dryRun of [false, true]) {
            await expect(
              service.createMany(
                testUserId,
                testDeckId,
                { cards: flashcards(1), dryRun },
                key,
              ),
            ).rejects.toThrow(BadRequestException);
          }
        }
        expect(await cardCount()).toBe(0);
      });

      it('should answer a retry with the first result after the deck was deleted', async () => {
        const first = await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(2) },
          'key-1',
        );
        await db
          .update(decks)
          .set({ deletedAt: new Date() })
          .where(eq(decks.id, testDeckId));

        const retry = await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(2) },
          'key-1',
        );

        expect(retry).toEqual(first);
      });

      it('should treat ids written in capitals as the same request', async () => {
        const first = await service.createMany(
          testUserId,
          testDeckId,
          { cards: flashcards(1) },
          'key-1',
        );

        const retry = await service.createMany(
          testUserId,
          testDeckId.toUpperCase(),
          { cards: flashcards(1, versionId.toUpperCase()) },
          'key-1',
        );

        expect(retry).toEqual(first);
        expect(await cardCount()).toBe(1);
      });
    });
  });

  describe('previewMany', () => {
    const MISSING_VERSION = '00000000-0000-7000-8000-000000000000';
    const typing = {
      name: 'Typing',
      html: '<input>',
      css: 'input { font-size: 2rem }',
      js: 'function render() {}',
    };

    const flashcard = (index = 1, stepTypeVersionId = versionId) => ({
      stepTypeVersionId,
      label: 'Flashcard',
      data: { front: `front ${index}`, back: `back ${index}` },
    });
    const typed = (word = 'hola', draft = 'Typing') => ({
      draft,
      label: 'Type it',
      data: { word },
    });

    const cardCount = async (): Promise<number> =>
      (await db.select().from(cards)).length;

    it('should return the cards as they would be saved, and each version they name once, with its code', async () => {
      await db
        .update(stepTypeVersions)
        .set({ html: '<p></p>', css: 'p {}', js: 'function render() {}' })
        .where(eq(stepTypeVersions.id, versionId));

      const preview = await service.previewMany(testUserId, {
        cards: [
          { steps: [flashcard(1), flashcard(2)] },
          { steps: [flashcard(3), flashcard(4, otherVersionId)] },
        ],
      });

      expect(preview.deck).toBeNull();
      expect(preview.drafts).toEqual([]);
      expect(preview.cards).toEqual([
        { steps: [flashcard(1), flashcard(2)] },
        { steps: [flashcard(3), flashcard(4, otherVersionId)] },
      ]);
      expect(
        preview.versions.map((usable) => usable.stepTypeName).sort(),
      ).toEqual(['CHESS', 'FLASH_CARD_GENERAL']);
      expect(
        preview.versions.find((usable) => usable.version.id === versionId)
          ?.version,
      ).toMatchObject({ version: 1, html: '<p></p>', css: 'p {}', js: 'function render() {}' });
    });

    it('should save nothing', async () => {
      await service.previewMany(testUserId, {
        deckId: testDeckId,
        cards: [{ steps: [flashcard()] }],
      });

      expect(await cardCount()).toBe(0);
    });

    it("should take the largest batch create would, and refuse one card more", async () => {
      const batch = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          steps: [flashcard(index)],
        }));

      const full = await service.previewMany(testUserId, {
        cards: batch(MAX_CARDS_PER_BATCH),
      });
      expect(full.cards).toHaveLength(MAX_CARDS_PER_BATCH);

      await expect(
        service.previewMany(testUserId, { cards: batch(MAX_CARDS_PER_BATCH + 1) }),
      ).rejects.toThrow(BadRequestException);
    });

    it.each([
      ['no cards', { cards: [] }],
      ['a card with no steps', { cards: [{ steps: [] }] }],
      ['cards that are not a list', { cards: 'cards' }],
      ['nothing at all', undefined],
    ])('should refuse %s', async (_name, dto) => {
      await expect(
        service.previewMany(testUserId, dto as never),
      ).rejects.toThrow(BadRequestException);
    });

    it('should hold a step to the rules a save has, naming it', async () => {
      await expect(
        service.previewMany(testUserId, {
          cards: [
            { steps: [flashcard()] },
            { steps: [flashcard(), { ...flashcard(), data: 'text' as never }] },
          ],
        }),
      ).rejects.toThrow('cards[1].steps[1].data: must be a JSON object');
    });

    describe('the deck', () => {
      it('should name the deck the cards are meant for', async () => {
        const preview = await service.previewMany(testUserId, {
          deckId: testDeckId,
          cards: [{ steps: [flashcard()] }],
        });

        expect(preview.deck).toEqual({ id: testDeckId, name: 'Test Deck' });
      });

      it("should refuse a deck that is missing or another user's", async () => {
        const [other] = await db
          .insert(users)
          .values({ email: 'other@example.com' })
          .returning();
        const [theirs] = await db
          .insert(decks)
          .values({
            userId: other.id,
            name: 'Theirs',
            newCardsPerDay: 20,
            reviewCardsPerDay: 100,
          })
          .returning();

        for (const deckId of [MISSING_VERSION, theirs.id]) {
          await expect(
            service.previewMany(testUserId, {
              deckId,
              cards: [{ steps: [flashcard()] }],
            }),
          ).rejects.toThrow(new NotFoundException('Deck not found'));
        }
      });
    });

    describe('step type versions', () => {
      it('should name the step whose version is missing', async () => {
        await expect(
          service.previewMany(testUserId, {
            cards: [
              { steps: [flashcard()] },
              { steps: [flashcard(), flashcard(2, MISSING_VERSION)] },
            ],
          }),
        ).rejects.toThrow(
          new NotFoundException(
            'cards[1].steps[1]: step type version not found',
          ),
        );
      });

      it("should answer the same for another user's version", async () => {
        const [other] = await db
          .insert(users)
          .values({ email: 'other@example.com' })
          .returning();
        const theirs = await insertStepTypeVersion(db, {
          userId: other.id,
          name: 'Theirs',
        });

        await expect(
          service.previewMany(testUserId, {
            cards: [{ steps: [flashcard(1, theirs)] }],
          }),
        ).rejects.toThrow('cards[0].steps[0]: step type version not found');
      });

      it('should read a version id in capitals as the same version', async () => {
        const preview = await service.previewMany(testUserId, {
          cards: [
            { steps: [flashcard(1), flashcard(2, versionId.toUpperCase())] },
          ],
        });

        expect(preview.versions).toHaveLength(1);
      });
    });

    describe('drafts', () => {
      it('should take a step drawn by a draft: step type code that is not saved', async () => {
        const preview = await service.previewMany(testUserId, {
          cards: [{ steps: [typed(), flashcard()] }],
          drafts: [typing],
        });

        expect(preview.drafts).toEqual([typing]);
        expect(preview.cards[0].steps[0]).toEqual(typed());
        expect(preview.versions).toHaveLength(1);
      });

      it('should leave out a draft no step uses, and say how many were left out', async () => {
        const preview = await service.previewMany(testUserId, {
          cards: [{ steps: [flashcard()] }],
          drafts: [typing],
        });

        expect(preview.drafts).toEqual([]);
        expect(preview.unusedDrafts).toBe(1);

        const used = await service.previewMany(testUserId, {
          cards: [{ steps: [typed()] }],
          drafts: [typing],
        });
        expect(used.unusedDrafts).toBe(0);
      });

      it('should hold a draft\'s name to the rules a step type\'s name has', async () => {
        const invisible = 'Typ\u200bing';
        await expect(
          service.previewMany(testUserId, {
            cards: [{ steps: [typed('hola', invisible)] }],
            drafts: [{ ...typing, name: invisible }],
          }),
        ).rejects.toThrow(
          'must not contain control or invisible characters',
        );
      });

      it('should read look-alike forms of a name as one name, as a save does', async () => {
        const preview = await service.previewMany(testUserId, {
          cards: [{ steps: [typed('hola', '\uff34yping')] }],
          drafts: [typing],
        });

        expect(preview.drafts).toEqual([typing]);
        expect(preview.cards[0].steps[0].draft).toBe('Typing');
      });

      it('should name the step that asks for a draft that was not sent', async () => {
        await expect(
          service.previewMany(testUserId, {
            cards: [{ steps: [flashcard(), typed('hola', 'Cloze')] }],
            drafts: [typing],
          }),
        ).rejects.toThrow(
          new BadRequestException(
            'cards[0].steps[1]: no draft is named "Cloze"',
          ),
        );
      });

      it('should refuse two drafts with one name', async () => {
        await expect(
          service.previewMany(testUserId, {
            cards: [{ steps: [typed()] }],
            drafts: [typing, { ...typing, js: 'function render() { }' }],
          }),
        ).rejects.toThrow(
          new BadRequestException('drafts[1]: another draft is named "Typing"'),
        );
      });

      // Built in the test: the version's id exists only once it has started.
      it.each([
        ['a version and a draft', () => ({ ...flashcard(), draft: 'Typing' })],
        ['neither', () => ({ label: 'Flashcard', data: {} })],
      ])('should refuse a step with %s, naming it', async (_name, step) => {
        await expect(
          service.previewMany(testUserId, {
            cards: [{ steps: [step() as never] }],
            drafts: [typing],
          }),
        ).rejects.toThrow(
          'cards[0].steps[0]: must name stepTypeVersionId or draft, one of the two',
        );
      });

      it('should refuse a draft with no js, and more drafts than a preview takes', async () => {
        await expect(
          service.previewMany(testUserId, {
            cards: [{ steps: [typed()] }],
            drafts: [{ ...typing, js: '  ' }],
          }),
        ).rejects.toThrow('drafts[0].js: must not be empty');

        const tooMany = Array.from(
          { length: MAX_PREVIEW_DRAFTS + 1 },
          (_, index) => ({ ...typing, name: `Typing ${index}` }),
        );
        await expect(
          service.previewMany(testUserId, {
            cards: [{ steps: [typed('hola', 'Typing 0')] }],
            drafts: tooMany,
          }),
        ).rejects.toThrow(BadRequestException);
      });
    });

    it('should refuse cards whose step types hold more code than a preview carries', async () => {
      const part = 'x'.repeat(MAX_PREVIEW_CODE_LENGTH / 5);
      const heavy = async (name: string): Promise<string> => {
        const id = await insertStepTypeVersion(db, { userId: testUserId, name });
        await db
          .update(stepTypeVersions)
          .set({ html: part, css: part, js: part })
          .where(eq(stepTypeVersions.id, id));
        return id;
      };
      const first = await heavy('Heavy 1');
      const second = await heavy('Heavy 2');

      // One of them fits.
      const preview = await service.previewMany(testUserId, {
        cards: [{ steps: [flashcard(1, first)] }],
      });
      expect(preview.versions).toHaveLength(1);

      await expect(
        service.previewMany(testUserId, {
          cards: [{ steps: [flashcard(1, first), flashcard(2, second)] }],
        }),
      ).rejects.toThrow(
        new BadRequestException(
          `The step types these cards use hold ${(MAX_PREVIEW_CODE_LENGTH / 5) * 6} characters of code together, and a preview carries at most ${MAX_PREVIEW_CODE_LENGTH}. Preview fewer cards at a time`,
        ),
      );
    });

    it('should refuse cards drawn by more versions and drafts than a preview carries', async () => {
      const versionIds = await Promise.all(
        Array.from({ length: MAX_PREVIEW_SOURCES }, (_, index) =>
          insertStepTypeVersion(db, { userId: testUserId, name: `Mine ${index}` }),
        ),
      );
      const atTheLimit = versionIds.map((id, index) => flashcard(index, id));

      const preview = await service.previewMany(testUserId, {
        cards: [{ steps: atTheLimit }],
      });
      expect(preview.versions).toHaveLength(MAX_PREVIEW_SOURCES);

      await expect(
        service.previewMany(testUserId, {
          cards: [{ steps: [...atTheLimit, typed()] }],
          drafts: [typing],
        }),
      ).rejects.toThrow(
        new BadRequestException(
          `These cards are drawn by ${MAX_PREVIEW_SOURCES + 1} step type versions and drafts, and a preview carries at most ${MAX_PREVIEW_SOURCES}. Preview fewer cards at a time`,
        ),
      );
    });
  });

  describe('findOne', () => {
    it('should return card with its steps', async () => {
      const created = await service.create(testUserId, testDeckId, {
        steps: [
          {
            stepTypeVersionId: versionId,
            label: 'Front',
            data: { text: 'Question' },
          },
          {
            stepTypeVersionId: versionId,
            label: 'Back',
            data: { text: 'Answer' },
          },
        ],
      });

      const result = await service.findOne(testUserId, testDeckId, created.id);

      expect(result.id).toBe(created.id);
      expect(result.steps).toHaveLength(2);
    });

    it('should throw NotFoundException when card does not exist', async () => {
      await expect(
        service.findOne(
          testUserId,
          testDeckId,
          '00000000-0000-0000-0000-000000000000',
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('should replace steps and return updated card', async () => {
      const created = await service.create(testUserId, testDeckId, {
        steps: [
          {
            stepTypeVersionId: versionId,
            label: 'Front',
            data: { text: 'Old' },
          },
        ],
      });

      const result = await service.update(testUserId, testDeckId, created.id, {
        steps: [
          {
            stepTypeVersionId: versionId,
            label: 'New Front',
            data: { text: 'Updated' },
          },
          {
            stepTypeVersionId: otherVersionId,
            label: 'Position',
            data: { fen: '8/8/8/8/8/8/8/8 w - - 0 1' },
          },
        ],
      });

      expect(result.id).toBe(created.id);
      expect(result.steps).toHaveLength(2);
      expect(result.steps[0].label).toBe('New Front');
      expect(result.steps[0].data).toEqual({ text: 'Updated' });
      expect(result.steps[1].stepTypeVersionId).toBe(otherVersionId);
    });

    it('should throw NotFoundException when card does not exist', async () => {
      await expect(
        service.update(
          testUserId,
          testDeckId,
          '00000000-0000-0000-0000-000000000000',
          {
            steps: [
              {
                stepTypeVersionId: versionId,
                label: 'Front',
                data: { text: 'Nope' },
              },
            ],
          },
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    it('should delete card and its steps', async () => {
      const created = await service.create(testUserId, testDeckId, {
        steps: [
          {
            stepTypeVersionId: versionId,
            label: 'Front',
            data: { text: 'Delete me' },
          },
        ],
      });

      await expect(
        service.remove(testUserId, testDeckId, created.id),
      ).resolves.toBeUndefined();

      // Verify card is gone
      await expect(
        service.findOne(testUserId, testDeckId, created.id),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException when card does not exist', async () => {
      await expect(
        service.remove(
          testUserId,
          testDeckId,
          '00000000-0000-0000-0000-000000000000',
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('create - deleted decks', () => {
    it('should not create a card in a deleted deck', async () => {
      await db
        .update(decks)
        .set({ deletedAt: new Date() })
        .where(eq(decks.id, testDeckId));

      await expect(
        service.create(testUserId, testDeckId, { steps: [] }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should never leave a live card in a deck deleted at the same time', async () => {
      const decksDao = new DecksDao(db);

      await Promise.allSettled([
        service.create(testUserId, testDeckId, { steps: [] }),
        decksDao.softDeleteDeck(testUserId, testDeckId),
      ]);

      const liveCards = await db
        .select()
        .from(cards)
        .where(and(eq(cards.deckId, testDeckId), isNull(cards.deletedAt)));
      expect(liveCards).toEqual([]);
    });
  });

  describe('create - templates', () => {
    const insertTemplate = async (userId: string | null, name: string) => {
      const [template] = await db
        .insert(cardTemplates)
        .values({ userId, name })
        .returning();
      return template;
    };

    it('should accept a built-in template', async () => {
      const template = await insertTemplate(null, 'Vocabulary');

      const result = await service.create(testUserId, testDeckId, {
        templateId: template.id,
        steps: [],
      });

      expect(result.templateId).toBe(template.id);
    });

    it("should accept the user's own template", async () => {
      const template = await insertTemplate(testUserId, 'Mine');

      const result = await service.create(testUserId, testDeckId, {
        templateId: template.id,
        steps: [],
      });

      expect(result.templateId).toBe(template.id);
    });

    it("should reject another user's template", async () => {
      const [otherUser] = await db
        .insert(users)
        .values({ email: 'other@example.com' })
        .returning();
      const template = await insertTemplate(otherUser.id, 'Theirs');

      await expect(
        service.create(testUserId, testDeckId, {
          templateId: template.id,
          steps: [],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject a template id that is not a UUID', async () => {
      await expect(
        service.create(testUserId, testDeckId, {
          templateId: 'VOCAB',
          steps: [],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('step type versions', () => {
    const MISSING_ID = '00000000-0000-7000-8000-000000000000';
    let ownVersionId: string;
    let othersVersionId: string;

    const stepWith = (stepTypeVersionId: string) => ({
      stepTypeVersionId,
      label: 'Front',
      data: {},
    });

    beforeEach(async () => {
      const [other] = await db
        .insert(users)
        .values({ email: 'owner@example.com' })
        .returning();
      ownVersionId = await insertStepTypeVersion(db, {
        userId: testUserId,
        name: 'Mine',
      });
      othersVersionId = await insertStepTypeVersion(db, {
        userId: other.id,
        name: 'Theirs',
      });
    });

    it("should accept a version of the user's own step type", async () => {
      const result = await service.create(testUserId, testDeckId, {
        steps: [stepWith(ownVersionId), stepWith(versionId)],
      });

      expect(result.steps.map((step) => step.stepTypeVersionId)).toEqual([
        ownVersionId,
        versionId,
      ]);
    });

    it("should reject a version of another user's step type on create", async () => {
      await expect(
        service.create(testUserId, testDeckId, {
          steps: [stepWith(othersVersionId)],
        }),
      ).rejects.toThrow(new NotFoundException('Step type version not found'));

      expect(await service.findAll(testUserId, testDeckId)).toEqual([]);
    });

    it('should reject a version that does not exist on create', async () => {
      await expect(
        service.create(testUserId, testDeckId, {
          steps: [stepWith(versionId), stepWith(MISSING_ID)],
        }),
      ).rejects.toThrow(new NotFoundException('Step type version not found'));
    });

    it('should accept one version used by several steps, written in either case', async () => {
      const result = await service.create(testUserId, testDeckId, {
        steps: [stepWith(versionId), stepWith(versionId.toUpperCase())],
      });

      expect(result.steps.map((step) => step.stepTypeVersionId)).toEqual([
        versionId,
        versionId,
      ]);
    });

    it("should reject moving a kept step to another user's version", async () => {
      const card = await service.create(testUserId, testDeckId, {
        steps: [stepWith(versionId)],
      });

      await expect(
        service.update(testUserId, testDeckId, card.id, {
          steps: [{ ...stepWith(othersVersionId), id: card.steps[0].id }],
        }),
      ).rejects.toThrow(new NotFoundException('Step type version not found'));
    });

    it("should reject a version of another user's step type on update", async () => {
      const card = await service.create(testUserId, testDeckId, {
        steps: [stepWith(versionId)],
      });

      await expect(
        service.update(testUserId, testDeckId, card.id, {
          steps: [stepWith(othersVersionId)],
        }),
      ).rejects.toThrow(new NotFoundException('Step type version not found'));

      const unchanged = await service.findOne(testUserId, testDeckId, card.id);
      expect(unchanged.steps[0].stepTypeVersionId).toBe(versionId);
    });
  });

  describe('create - step validation', () => {
    const createWith = (step: unknown) =>
      service.create(testUserId, testDeckId, {
        steps: [step],
      } as never);

    it('should number steps from 1 in the order given', async () => {
      const result = await service.create(testUserId, testDeckId, {
        steps: [
          {
            stepTypeVersionId: otherVersionId,
            label: 'Pronunciation',
            data: { url: 'a.mp3' },
          },
          {
            stepTypeVersionId: versionId,
            label: 'Meaning',
            data: { text: 'brief' },
          },
          {
            stepTypeVersionId: otherVersionId,
            label: 'Watch',
            data: { url: 'a.lottie' },
          },
        ],
      });

      expect(result.steps.map((step) => step.position)).toEqual([1, 2, 3]);
      expect(result.steps[2].stepTypeVersionId).toBe(otherVersionId);
    });

    it('should reject a step whose value is not a JSON object', async () => {
      await expect(
        createWith({
          stepTypeVersionId: versionId,
          label: 'Front',
          data: 'text',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject a step without a step type version', async () => {
      await expect(createWith({ label: 'Front', data: {} })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject a blank label', async () => {
      await expect(
        createWith({ stepTypeVersionId: versionId, label: '  ', data: {} }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject steps that are not an array', async () => {
      await expect(
        service.create(testUserId, testDeckId, { steps: 'nope' } as never),
      ).rejects.toThrow(BadRequestException);
    });

    it('should not create the card when a step is invalid', async () => {
      await expect(
        createWith({ stepTypeVersionId: versionId, label: 'Front', data: [] }),
      ).rejects.toThrow(BadRequestException);

      expect(await service.findAll(testUserId, testDeckId)).toEqual([]);
    });
  });

  describe('update - steps named for removal', () => {
    const step = (label: string, id?: string) => ({
      ...(id ? { id } : {}),
      stepTypeVersionId: versionId,
      label,
      data: {},
    });

    const createTwoStepCard = () =>
      service.create(testUserId, testDeckId, {
        steps: [step('First'), step('Second')],
      });

    const labelsOf = async (cardId: string): Promise<string[]> =>
      (await service.findOne(testUserId, testDeckId, cardId)).steps.map(
        (item) => item.label,
      );

    it('should refuse to drop a step that was left out but not named', async () => {
      const created = await createTwoStepCard();
      const [first, second] = created.steps;

      await expect(
        service.update(
          testUserId,
          testDeckId,
          created.id,
          { steps: [step('First', first.id)] },
          { removeStepIds: [] },
        ),
      ).rejects.toThrow(
        `Step ${second.id} is not in steps. Send it with its id to keep it, or name it in removeStepIds to delete it`,
      );
      expect(await labelsOf(created.id)).toEqual(['First', 'Second']);
    });

    it('should drop a step that was left out and named', async () => {
      const created = await createTwoStepCard();
      const [first, second] = created.steps;

      const result = await service.update(
        testUserId,
        testDeckId,
        created.id,
        { steps: [step('First', first.id), step('Third')] },
        { removeStepIds: [second.id.toUpperCase()] },
      );

      expect(result.steps.map((item) => item.label)).toEqual(['First', 'Third']);
    });

    it('should refuse a named step that is kept, or is not a step of the card', async () => {
      const created = await createTwoStepCard();
      const [first, second] = created.steps;
      const keepBoth = { steps: [step('First', first.id), step('Second', second.id)] };

      for (const named of [first.id, '00000000-0000-7000-8000-000000000000']) {
        await expect(
          service.update(testUserId, testDeckId, created.id, keepBoth, {
            removeStepIds: [named],
          }),
        ).rejects.toThrow(
          `removeStepIds names ${named}, which is not a step this change leaves out`,
        );
      }
      expect(await labelsOf(created.id)).toEqual(['First', 'Second']);
    });

    it('should drop steps left out when no list is asked for, as the REST route does', async () => {
      const created = await createTwoStepCard();

      const result = await service.update(testUserId, testDeckId, created.id, {
        steps: [step('First', created.steps[0].id)],
      });

      expect(result.steps.map((item) => item.label)).toEqual(['First']);
    });
  });

  describe('update - stable step ids', () => {
    const createTwoStepCard = () =>
      service.create(testUserId, testDeckId, {
        steps: [
          { stepTypeVersionId: versionId, label: 'First', data: { text: '1' } },
          {
            stepTypeVersionId: versionId,
            label: 'Second',
            data: { text: '2' },
          },
        ],
      });

    it('should keep the id of a step sent back with its id', async () => {
      const created = await createTwoStepCard();
      const [first, second] = created.steps;

      const result = await service.update(testUserId, testDeckId, created.id, {
        steps: [
          {
            id: first.id,
            stepTypeVersionId: versionId,
            label: 'Renamed',
            data: {},
          },
          {
            id: second.id,
            stepTypeVersionId: versionId,
            label: 'Second',
            data: {},
          },
        ],
      });

      expect(result.steps.map((step) => step.id)).toEqual([
        first.id,
        second.id,
      ]);
      expect(result.steps[0].label).toBe('Renamed');
    });

    it('should reorder steps without changing their ids', async () => {
      const created = await createTwoStepCard();
      const [first, second] = created.steps;

      const result = await service.update(testUserId, testDeckId, created.id, {
        steps: [
          {
            id: second.id,
            stepTypeVersionId: versionId,
            label: 'Second',
            data: {},
          },
          {
            id: first.id,
            stepTypeVersionId: versionId,
            label: 'First',
            data: {},
          },
        ],
      });

      expect(result.steps.map((step) => [step.id, step.position])).toEqual([
        [second.id, 1],
        [first.id, 2],
      ]);
    });

    it('should reject a step id that belongs to another card', async () => {
      const created = await createTwoStepCard();
      const other = await createTwoStepCard();

      await expect(
        service.update(testUserId, testDeckId, created.id, {
          steps: [
            {
              id: other.steps[0].id,
              stepTypeVersionId: versionId,
              label: 'Stolen',
              data: {},
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      // Neither card changed
      const unchanged = await service.findOne(testUserId, testDeckId, other.id);
      expect(unchanged.steps.map((step) => step.label)).toEqual([
        'First',
        'Second',
      ]);
    });

    it('should reject the same step id sent twice', async () => {
      const created = await createTwoStepCard();
      const step = {
        id: created.steps[0].id,
        stepTypeVersionId: versionId,
        label: 'Twice',
        data: {},
      };

      await expect(
        service.update(testUserId, testDeckId, created.id, {
          steps: [step, step],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('update - concurrency', () => {
    it('should apply two simultaneous edits one after the other', async () => {
      const created = await service.create(testUserId, testDeckId, {
        steps: [{ stepTypeVersionId: versionId, label: 'Original', data: {} }],
      });
      const replaceWith = (prefix: string) =>
        service.update(testUserId, testDeckId, created.id, {
          steps: [
            { stepTypeVersionId: versionId, label: `${prefix} 1`, data: {} },
            { stepTypeVersionId: versionId, label: `${prefix} 2`, data: {} },
          ],
        });

      await Promise.all([replaceWith('A'), replaceWith('B')]);

      const result = await service.findOne(testUserId, testDeckId, created.id);
      expect(result.steps.map((step) => step.position)).toEqual([1, 2]);
      const prefixes = new Set(result.steps.map((step) => step.label[0]));
      expect(prefixes.size).toBe(1);
    });
  });

  describe('remove - steps', () => {
    it("should keep the card's steps so it can be restored", async () => {
      const created = await service.create(testUserId, testDeckId, {
        steps: [{ stepTypeVersionId: versionId, label: 'Front', data: {} }],
      });

      await service.remove(testUserId, testDeckId, created.id);

      const remaining = await db
        .select()
        .from(steps)
        .where(eq(steps.cardId, created.id));
      expect(remaining).toHaveLength(1);
    });

    it('should delete a card that has review history', async () => {
      const created = await service.create(testUserId, testDeckId, {
        steps: [],
      });
      await db.insert(reviewLogs).values({
        cardId: created.id,
        userId: testUserId,
        rating: 'GOOD',
        state: 'NEW',
        dueAt: new Date(),
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        lastElapsedDays: 0,
        scheduledDays: 0,
        learningStep: 0,
        reviewedAt: new Date(),
      });

      await service.remove(testUserId, testDeckId, created.id);

      await expect(
        service.findOne(testUserId, testDeckId, created.id),
      ).rejects.toThrow(NotFoundException);
      expect(await db.select().from(reviewLogs)).toHaveLength(1);
    });

    it('should not let a deleted card be edited or deleted again', async () => {
      const created = await service.create(testUserId, testDeckId, {
        steps: [],
      });
      await service.remove(testUserId, testDeckId, created.id);

      await expect(
        service.update(testUserId, testDeckId, created.id, { steps: [] }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.remove(testUserId, testDeckId, created.id),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
