import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CardsService } from './cards.service';
import { CardsDao } from '../repositories/cards.dao';
import { StepsDao } from '../repositories/steps.dao';
import { CardTemplatesDao } from '../repositories/card-templates.dao';
import { DecksDao } from '../repositories/decks.dao';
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
  reviewLogs,
} from '@repo/db';
import { and, eq, isNull } from 'drizzle-orm';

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
