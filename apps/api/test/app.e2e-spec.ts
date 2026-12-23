import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { Pool } from 'pg';
import { AppModule } from './../src/app.module';
import { PG_POOL } from './../src/db/database.module';
import { setUpMcp } from './../src/mcp/mcp.setup';

describe('App (e2e)', () => {
  let app: INestApplication<App>;
  let pool: Pool;

  // Shared state across sequential tests
  let accessToken: string;
  let deckId: string;
  let cardId: string;
  // Version 1 of a built-in step type, inserted below.
  let flashCardVersionId: string;

  beforeAll(async () => {
    // Set env vars so ConfigService picks them up
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.JWT_SECRET = 'test-secret';
    // No BETTER_AUTH_SECRET, as on a preview: it is derived from JWT_SECRET.
    delete process.env.BETTER_AUTH_SECRET;

    // Create a non-SSL pool for testcontainer
    pool = new Pool({
      connectionString: process.env.TEST_DATABASE_URL,
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .compile();

    // Wired as main.ts wires it.
    app = moduleFixture.createNestApplication({ bodyParser: false });
    await setUpMcp(app);
    // Listens once, on 127.0.0.1. Otherwise supertest opens a port per
    // request on every address, and may be handed one another local program
    // holds on 127.0.0.1: the request then reaches that program, and is a 404.
    await app.listen(0, '127.0.0.1');

    // Clear all tables in FK-safe order
    await pool.query(`
      TRUNCATE TABLE steps, review_logs, cards, decks, users CASCADE
    `);

    // The migration seeds built-in step types, but the truncate above removes
    // them: step_types references users.
    const stepType = await pool.query<{ id: string }>(
      `INSERT INTO step_types (name) VALUES ('FLASH_CARD_GENERAL') RETURNING id`,
    );
    const version = await pool.query<{ id: string }>(
      `INSERT INTO step_type_versions (step_type_id, version)
       VALUES ($1, 1) RETURNING id`,
      [stepType.rows[0].id],
    );
    flashCardVersionId = version.rows[0].id;
  });

  afterAll(async () => {
    await app.close();
    // pool.end() is already called by DbShutdown.onApplicationShutdown()
  });

  // ─── Auth Endpoints ──────────────────────────────────────

  describe('Auth', () => {
    it('POST /auth/register — should register a new user', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          email: 'test@example.com',
          password: 'password123',
          name: 'Test User',
        })
        .expect(201);

      expect(res.body.accessToken).toBeDefined();
      expect(res.body.user).toBeDefined();
      expect(res.body.user.email).toBe('test@example.com');
      expect(res.body.user.name).toBe('Test User');
      expect(res.body.user.id).toBeDefined();

      accessToken = res.body.accessToken;
    });

    it('POST /auth/register — should return 409 for duplicate email', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          email: 'test@example.com',
          password: 'password123',
        })
        .expect(409);
    });

    it('POST /auth/login — should login with valid credentials', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: 'test@example.com',
          password: 'password123',
        })
        .expect(201);

      expect(res.body.accessToken).toBeDefined();
      expect(res.body.user.email).toBe('test@example.com');

      // Use this token for the rest of the tests
      accessToken = res.body.accessToken;
    });

    it('POST /auth/login — should return 401 for wrong password', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: 'test@example.com',
          password: 'wrongpassword',
        })
        .expect(401);
    });
  });

  // ─── Decks Endpoints ─────────────────────────────────────

  describe('Decks', () => {
    it('POST /decks — should create a deck', async () => {
      const res = await request(app.getHttpServer())
        .post('/decks')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Japanese Vocab',
          description: 'Basic vocabulary',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
        })
        .expect(201);

      expect(res.body.name).toBe('Japanese Vocab');
      expect(res.body.id).toBeDefined();
      deckId = res.body.id;
    });

    it('GET /decks — should return all decks for the user', async () => {
      const res = await request(app.getHttpServer())
        .get('/decks')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(1);
      expect(res.body[0].name).toBe('Japanese Vocab');
    });

    it('GET /decks/:id — should return a single deck', async () => {
      const res = await request(app.getHttpServer())
        .get(`/decks/${deckId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(res.body.id).toBe(deckId);
      expect(res.body.name).toBe('Japanese Vocab');
    });

    it('PATCH /decks/:id — should update the deck', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/decks/${deckId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ name: 'Japanese Vocab Updated' })
        .expect(200);

      expect(res.body.name).toBe('Japanese Vocab Updated');
    });

    it('DELETE /decks/:id — should delete the deck', async () => {
      // Create a throwaway deck to delete
      const createRes = await request(app.getHttpServer())
        .post('/decks')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'To Delete',
          newCardsPerDay: 10,
          reviewCardsPerDay: 50,
        })
        .expect(201);

      const deleteId = createRes.body.id;

      await request(app.getHttpServer())
        .delete(`/decks/${deleteId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);
    });

    it('GET /decks/:id — should return 404 for deleted deck', async () => {
      const fakeId = '00000000-0000-0000-0000-000000000000';

      await request(app.getHttpServer())
        .get(`/decks/${fakeId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(404);
    });
  });

  // ─── Cards Endpoints ─────────────────────────────────────

  describe('Cards', () => {
    let cardDeckId: string;

    beforeAll(async () => {
      // Create a fresh deck for card tests
      const res = await request(app.getHttpServer())
        .post('/decks')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Card Test Deck',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
        })
        .expect(201);

      cardDeckId = res.body.id;
    });

    it('POST /decks/:deckId/cards — should create a card with steps', async () => {
      const res = await request(app.getHttpServer())
        .post(`/decks/${cardDeckId}/cards`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          steps: [
            {
              stepTypeVersionId: flashCardVersionId,
              label: 'front',
              data: { text: 'hello' },
            },
            {
              stepTypeVersionId: flashCardVersionId,
              label: 'back',
              data: { text: 'こんにちは' },
            },
          ],
        })
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.templateId).toBeNull();
      expect(
        res.body.steps.map((s: { position: number }) => s.position),
      ).toEqual([1, 2]);
      expect(res.body.steps).toHaveLength(2);
      expect(res.body.steps[0].label).toBe('front');
      expect(res.body.steps[1].label).toBe('back');

      cardId = res.body.id;
    });

    it('GET /decks/:deckId/cards — should list all cards with steps', async () => {
      const res = await request(app.getHttpServer())
        .get(`/decks/${cardDeckId}/cards`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(1);
      expect(res.body[0].steps).toHaveLength(2);
    });

    it('GET /decks/:deckId/cards/:id — should return a single card with steps', async () => {
      const res = await request(app.getHttpServer())
        .get(`/decks/${cardDeckId}/cards/${cardId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(res.body.id).toBe(cardId);
      expect(res.body.steps).toHaveLength(2);
    });

    it('PATCH /decks/:deckId/cards/:id — should replace steps', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/decks/${cardDeckId}/cards/${cardId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          steps: [
            {
              stepTypeVersionId: flashCardVersionId,
              label: 'front',
              data: { text: 'goodbye' },
            },
            {
              stepTypeVersionId: flashCardVersionId,
              label: 'back',
              data: { text: 'さようなら' },
            },
          ],
        })
        .expect(200);

      expect(res.body.steps).toHaveLength(2);
      expect(res.body.steps[0].data).toEqual({ text: 'goodbye' });
    });

    it('DELETE /decks/:deckId/cards/:id — should delete the card', async () => {
      await request(app.getHttpServer())
        .delete(`/decks/${cardDeckId}/cards/${cardId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);
    });

    it('GET /decks/:deckId/cards/:id — should return 404 for deleted card', async () => {
      await request(app.getHttpServer())
        .get(`/decks/${cardDeckId}/cards/${cardId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(404);
    });
  });

  // ─── Card Template Endpoints ─────────────────────────────

  describe('Card templates', () => {
    let templateId: string;

    beforeAll(async () => {
      // The migration seeds built-in templates, but the suite truncates them.
      const result = await pool.query<{ id: string }>(
        `INSERT INTO card_templates (name, step_definitions)
         VALUES ('Standard flashcard', $1::jsonb)
         RETURNING id`,
        [
          JSON.stringify([
            { stepTypeVersionId: flashCardVersionId, label: 'Flashcard' },
          ]),
        ],
      );
      templateId = result.rows[0].id;
    });

    it('GET /card-templates — should list built-in templates', async () => {
      const res = await request(app.getHttpServer())
        .get('/card-templates')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(res.body).toHaveLength(1);
      expect(res.body[0].id).toBe(templateId);
      expect(res.body[0].stepDefinitions).toEqual([
        { stepTypeVersionId: flashCardVersionId, label: 'Flashcard' },
      ]);
    });

    it('POST /decks/:deckId/cards — should create a card from a template', async () => {
      const res = await request(app.getHttpServer())
        .post(`/decks/${deckId}/cards`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          templateId,
          steps: [
            {
              stepTypeVersionId: flashCardVersionId,
              label: 'Flashcard',
              data: { text: 'brief' },
            },
          ],
        })
        .expect(201);

      expect(res.body.templateId).toBe(templateId);
    });

    it('POST /decks/:deckId/cards — should return 400 for an invalid step', async () => {
      await request(app.getHttpServer())
        .post(`/decks/${deckId}/cards`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          steps: [
            {
              stepTypeVersionId: flashCardVersionId,
              label: 'Flashcard',
              data: 'text',
            },
          ],
        })
        .expect(400);
    });

    it('POST /decks/:deckId/cards — should return 400 for a step type version that is not a UUID', async () => {
      await request(app.getHttpServer())
        .post(`/decks/${deckId}/cards`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          steps: [
            { stepTypeVersionId: 'RICH_TEXT', label: 'Flashcard', data: {} },
          ],
        })
        .expect(400);
    });

    it('POST /decks/:deckId/cards — should return 404 for an unknown step type version', async () => {
      const res = await request(app.getHttpServer())
        .post(`/decks/${deckId}/cards`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          steps: [
            {
              stepTypeVersionId: '00000000-0000-7000-8000-000000000000',
              label: 'Flashcard',
              data: {},
            },
          ],
        })
        .expect(404);

      expect(res.body.message).toBe('Step type version not found');
    });

    it('GET /card-templates — should return 401 without token', async () => {
      await request(app.getHttpServer()).get('/card-templates').expect(401);
    });
  });

  // ─── Step Type Endpoints ─────────────────────────────────

  describe('Cards in a batch', () => {
    let batchDeckId: string;

    const flashcards = (count: number, versionId = flashCardVersionId) =>
      Array.from({ length: count }, (_, index) => ({
        steps: [
          {
            stepTypeVersionId: versionId,
            label: 'Flashcard',
            data: { front: `front ${index + 1}`, back: `back ${index + 1}` },
          },
        ],
      }));

    const cardCount = async (): Promise<number> => {
      const res = await request(app.getHttpServer())
        .get(`/decks/${batchDeckId}/cards`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      return (res.body as unknown[]).length;
    };

    beforeEach(async () => {
      const res = await request(app.getHttpServer())
        .post('/decks')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ name: 'Batch deck', newCardsPerDay: 20, reviewCardsPerDay: 200 })
        .expect(201);
      batchDeckId = (res.body as { id: string }).id;
    });

    it('POST /decks/:deckId/cards/batch — should save every card and return their ids', async () => {
      const res = await request(app.getHttpServer())
        .post(`/decks/${batchDeckId}/cards/batch`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ cards: flashcards(3) })
        .expect(201);

      expect(res.body).toEqual({
        dryRun: false,
        cards: 3,
        cardIds: [expect.any(String), expect.any(String), expect.any(String)],
      });
      expect(await cardCount()).toBe(3);
    });

    it('POST /decks/:deckId/cards/batch — should answer a dry run with 200 and save nothing', async () => {
      const res = await request(app.getHttpServer())
        .post(`/decks/${batchDeckId}/cards/batch`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ cards: flashcards(2), dryRun: true })
        .expect(200);

      expect(res.body).toEqual({ dryRun: true, cards: 2, cardIds: [] });
      expect(await cardCount()).toBe(0);
    });

    it('POST /decks/:deckId/cards/batch — should save once for a request sent twice with one Idempotency-Key', async () => {
      const send = () =>
        request(app.getHttpServer())
          .post(`/decks/${batchDeckId}/cards/batch`)
          .set('Authorization', `Bearer ${accessToken}`)
          .set('Idempotency-Key', 'batch-key-1')
          .send({ cards: flashcards(2) })
          .expect(201);

      const first = await send();
      const retry = await send();

      expect(retry.body).toEqual(first.body);
      expect(await cardCount()).toBe(2);
    });

    it('POST /decks/:deckId/cards/batch — should return 409 for a used Idempotency-Key with other cards', async () => {
      const send = (count: number) =>
        request(app.getHttpServer())
          .post(`/decks/${batchDeckId}/cards/batch`)
          .set('Authorization', `Bearer ${accessToken}`)
          .set('Idempotency-Key', 'batch-key-2')
          .send({ cards: flashcards(count) });

      await send(1).expect(201);
      const res = await send(2).expect(409);

      expect(res.body.message).toBe(
        'This idempotency key was already used for a different request',
      );
      expect(await cardCount()).toBe(1);
    });

    it('POST /decks/:deckId/cards/batch — should save nothing and name the card when one is wrong', async () => {
      const cards = flashcards(3);
      cards[1] = flashcards(1, '00000000-0000-7000-8000-000000000000')[0];

      const res = await request(app.getHttpServer())
        .post(`/decks/${batchDeckId}/cards/batch`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ cards })
        .expect(404);

      expect(res.body.message).toBe(
        'cards[1].steps[0]: step type version not found',
      );
      expect(await cardCount()).toBe(0);
    });

    it('POST /decks/:deckId/cards/batch — should return 400 for no cards, no body, and a deck id that is not a UUID', async () => {
      const post = (path: string) =>
        request(app.getHttpServer())
          .post(path)
          .set('Authorization', `Bearer ${accessToken}`);

      await post(`/decks/${batchDeckId}/cards/batch`).send({ cards: [] }).expect(400);
      await post(`/decks/${batchDeckId}/cards/batch`).expect(400);
      await post('/decks/not-a-uuid/cards/batch').send({ cards: flashcards(1) }).expect(400);
    });

    it('POST /decks/:deckId/cards/batch — should return 404 for an unknown deck and 401 without token', async () => {
      await request(app.getHttpServer())
        .post('/decks/00000000-0000-7000-8000-000000000000/cards/batch')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ cards: flashcards(1) })
        .expect(404);
      await request(app.getHttpServer())
        .post(`/decks/${batchDeckId}/cards/batch`)
        .send({ cards: flashcards(1) })
        .expect(401);
    });
  });

  describe('Step types', () => {
    it('GET /step-types — should list built-in step types with their current version', async () => {
      const res = await request(app.getHttpServer())
        .get('/step-types')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(res.body).toHaveLength(1);
      expect(res.body[0].name).toBe('FLASH_CARD_GENERAL');
      expect(res.body[0].userId).toBeNull();
      expect(res.body[0].latestVersion).toMatchObject({
        id: flashCardVersionId,
        version: 1,
        permissions: [],
        fieldSchema: {},
        sampleData: {},
      });
      // The code is not part of the list.
      expect(res.body[0].latestVersion).not.toHaveProperty('js');
    });

    it("GET /step-types — should not list another user's step types", async () => {
      const other = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: 'step-type-owner@example.com', password: 'password123' })
        .expect(201);
      const otherUserId = (other.body as { user: { id: string } }).user.id;
      const stepType = await pool.query<{ id: string }>(
        `INSERT INTO step_types (user_id, name) VALUES ($1, 'Private') RETURNING id`,
        [otherUserId],
      );
      await pool.query(
        `INSERT INTO step_type_versions (step_type_id, version) VALUES ($1, 1)`,
        [stepType.rows[0].id],
      );

      const res = await request(app.getHttpServer())
        .get('/step-types')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect((res.body as { name: string }[]).map((t) => t.name)).toEqual([
        'FLASH_CARD_GENERAL',
      ]);
    });

    /** A step type owned by another user, with one version. */
    async function someoneElsesStepType(): Promise<{
      stepTypeId: string;
      versionId: string;
    }> {
      const owner = await pool.query<{ id: string }>(
        `INSERT INTO users (email) VALUES ($1) RETURNING id`,
        [`step-type-owner-${Date.now()}@example.com`],
      );
      const stepType = await pool.query<{ id: string }>(
        `INSERT INTO step_types (user_id, name) VALUES ($1, 'Private') RETURNING id`,
        [owner.rows[0].id],
      );
      const version = await pool.query<{ id: string }>(
        `INSERT INTO step_type_versions (step_type_id, version) VALUES ($1, 1) RETURNING id`,
        [stepType.rows[0].id],
      );
      return { stepTypeId: stepType.rows[0].id, versionId: version.rows[0].id };
    }

    it('GET /step-types/:id — should return one step type with its versions, without code', async () => {
      const { rows } = await pool.query<{ step_type_id: string }>(
        `SELECT step_type_id FROM step_type_versions WHERE id = $1`,
        [flashCardVersionId],
      );

      const res = await request(app.getHttpServer())
        .get(`/step-types/${rows[0].step_type_id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(res.body).toMatchObject({
        id: rows[0].step_type_id,
        name: 'FLASH_CARD_GENERAL',
        userId: null,
      });
      expect(res.body.versions).toHaveLength(1);
      expect(res.body.versions[0]).toMatchObject({
        id: flashCardVersionId,
        version: 1,
      });
      expect(res.body.versions[0]).not.toHaveProperty('js');
    });

    it("GET /step-types/:id — should return 404 for another user's step type", async () => {
      const { stepTypeId } = await someoneElsesStepType();

      const res = await request(app.getHttpServer())
        .get(`/step-types/${stepTypeId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(404);

      expect(res.body.message).toBe('Step type not found');
    });

    it('GET /step-types/:id — should return 400 for an id that is not a UUID, and 401 without token', async () => {
      await request(app.getHttpServer())
        .get('/step-types/not-a-uuid')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
      await request(app.getHttpServer())
        .get(`/step-types/${flashCardVersionId}`)
        .expect(401);
    });

    it('GET /step-type-versions/:id — should return one version with its code', async () => {
      await pool.query(
        `UPDATE step_type_versions SET js = 'function render() {}' WHERE id = $1`,
        [flashCardVersionId],
      );

      const res = await request(app.getHttpServer())
        .get(`/step-type-versions/${flashCardVersionId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(res.body).toMatchObject({
        id: flashCardVersionId,
        version: 1,
        html: '',
        css: '',
        js: 'function render() {}',
        fieldSchema: {},
        sampleData: {},
        permissions: [],
      });
    });

    it("GET /step-type-versions/:id — should return 404 for another user's version and for an unknown one", async () => {
      const { versionId } = await someoneElsesStepType();

      for (const id of [versionId, '00000000-0000-7000-8000-000000000000']) {
        const res = await request(app.getHttpServer())
          .get(`/step-type-versions/${id}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(404);
        expect(res.body.message).toBe('Step type version not found');
      }
    });

    it('GET /step-type-versions/:id — should return 400 for an id that is not a UUID, and 401 without token', async () => {
      await request(app.getHttpServer())
        .get('/step-type-versions/not-a-uuid')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
      await request(app.getHttpServer())
        .get(`/step-type-versions/${flashCardVersionId}`)
        .expect(401);
    });

    const typing = {
      name: 'Typing',
      description: 'Shows a word and asks for it to be typed',
      html: '<input id="answer">',
      css: 'input { font-size: 2rem }',
      js: 'function render({ data, root, step }) {}',
      fieldSchema: { type: 'object', required: ['word'] },
      sampleData: { word: 'hola' },
    };

    const postStepType = (body: object) =>
      request(app.getHttpServer())
        .post('/step-types')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(body);

    const myStepTypeNames = async (): Promise<string[]> => {
      const res = await request(app.getHttpServer())
        .get('/step-types')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      return (res.body as { name: string; userId: string | null }[])
        .filter((stepType) => stepType.userId !== null)
        .map((stepType) => stepType.name);
    };

    it('POST /step-types — should answer a dry run with 200 and save nothing', async () => {
      const res = await postStepType({ ...typing, dryRun: true }).expect(200);

      expect(res.body).toEqual({ dryRun: true, stepType: null });
      expect(await myStepTypeNames()).toEqual([]);
    });

    it('POST /step-types — should save a step type with version 1, and refuse its name a second time', async () => {
      const res = await postStepType(typing).expect(201);

      expect(res.body.dryRun).toBe(false);
      expect(res.body.stepType).toMatchObject({
        name: 'Typing',
        description: typing.description,
        latestVersion: { version: 1, sampleData: { word: 'hola' } },
      });
      expect(res.body.stepType.latestVersion).not.toHaveProperty('js');
      expect(await myStepTypeNames()).toEqual(['Typing']);

      const again = await postStepType({ ...typing, name: 'typing' }).expect(409);
      expect(again.body.message).toBe(
        'You already have a step type named "Typing". Add a new version to it with create_step_type_version, or pick a different name.',
      );
    });

    it('POST /step-types — should accept a signed-in body of about 500 kB, and refuse one over 1 MB with 413', async () => {
      const big = {
        ...typing,
        name: 'Big',
        html: 'h'.repeat(100_000),
        css: 'c'.repeat(100_000),
        js: 'j'.repeat(100_000),
        fieldSchema: { description: 'd'.repeat(90_000) },
        sampleData: { text: 't'.repeat(90_000) },
        dryRun: true,
      };
      await postStepType(big).expect(200);

      await postStepType({
        ...big,
        sampleData: { text: 't'.repeat(900_000) },
      }).expect(413);
    });

    it('POST /step-types — should return 400 without code, and 401 without token', async () => {
      const res = await postStepType({ ...typing, name: 'No code', js: '' }).expect(400);
      expect(res.body.message).toBe('js: must not be empty');

      await request(app.getHttpServer()).post('/step-types').send(typing).expect(401);
    });

    it('POST /step-types — should keep the small body limit for a request that is not signed in', async () => {
      const big = { ...typing, sampleData: { text: 't'.repeat(300_000) } };

      await request(app.getHttpServer()).post('/step-types').send(big).expect(413);
      await request(app.getHttpServer())
        .post('/step-types')
        .set('Authorization', 'Bearer not-a-token')
        .send(big)
        .expect(413);
    });

    it('POST /step-types/:id/versions — should save version 2, then refuse a change based on version 1', async () => {
      const created = await postStepType({ ...typing, name: 'Versioned' }).expect(201);
      const stepTypeId = (created.body as { stepType: { id: string } }).stepType.id;
      const change = {
        expectedVersion: 1,
        js: 'function render({ data, root, step }) { /* bigger */ }',
        fieldSchema: typing.fieldSchema,
        sampleData: typing.sampleData,
      };
      const postVersion = (id: string) =>
        request(app.getHttpServer())
          .post(`/step-types/${id}/versions`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send(change);

      const second = await postVersion(stepTypeId).expect(201);
      expect(second.body).toMatchObject({ version: 2 });
      expect(second.body).not.toHaveProperty('js');

      const stale = await postVersion(stepTypeId).expect(409);
      expect(stale.body.message).toBe(
        'Version 2 is the newest, not version 1. Read version 2 and base the change on it',
      );
    });

    it('POST /step-types/:id/versions — should return 404 for a built-in type, 400 for a bad id, 401 without token', async () => {
      const { rows } = await pool.query<{ step_type_id: string }>(
        `SELECT step_type_id FROM step_type_versions WHERE id = $1`,
        [flashCardVersionId],
      );
      const change = { expectedVersion: 1, js: 'x', fieldSchema: {}, sampleData: {} };
      const post = (path: string) =>
        request(app.getHttpServer()).post(path).set('Authorization', `Bearer ${accessToken}`).send(change);

      const builtIn = await post(`/step-types/${rows[0].step_type_id}/versions`).expect(404);
      expect(builtIn.body.message).toBe('Step type not found');
      await post('/step-types/not-a-uuid/versions').expect(400);
      await request(app.getHttpServer())
        .post(`/step-types/${rows[0].step_type_id}/versions`)
        .send(change)
        .expect(401);
    });
  });

  // ─── Malformed ids ───────────────────────────────────────

  describe('Due cards', () => {
    let dueDeckId: string;
    const authed = (req: request.Test) =>
      req.set('Authorization', `Bearer ${accessToken}`);

    const addCard = async (labels: string[]) => {
      const res = await authed(
        request(app.getHttpServer()).post(`/decks/${dueDeckId}/cards`),
      )
        .send({
          steps: labels.map((label) => ({
            stepTypeVersionId: flashCardVersionId,
            label,
            data: { text: label },
          })),
        })
        .expect(201);
      return res.body.id as string;
    };

    beforeAll(async () => {
      const res = await authed(request(app.getHttpServer()).post('/decks'))
        .send({
          name: 'Due Test Deck',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
        })
        .expect(201);
      dueDeckId = res.body.id;
    });

    it('GET /decks/:deckId/due-cards — should return nothing for a deck with no cards', async () => {
      const res = await authed(
        request(app.getHttpServer()).get(`/decks/${dueDeckId}/due-cards`),
      ).expect(200);

      expect(res.body).toEqual({
        deck: { id: dueDeckId, name: 'Due Test Deck' },
        cards: [],
        total: 0,
      });
    });

    it('GET /decks/:deckId/due-cards — should ask every step of a new card', async () => {
      const cardId = await addCard(['yo', 'ellos']);

      const res = await authed(
        request(app.getHttpServer()).get(`/decks/${dueDeckId}/due-cards`),
      ).expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.cards).toEqual([
        {
          id: cardId,
          deckId: dueDeckId,
          steps: [
            {
              id: expect.any(String),
              position: 1,
              label: 'yo',
              stepTypeVersionId: flashCardVersionId,
              data: { text: 'yo' },
              show: 'ask',
            },
            {
              id: expect.any(String),
              position: 2,
              label: 'ellos',
              stepTypeVersionId: flashCardVersionId,
              data: { text: 'ellos' },
              show: 'ask',
            },
          ],
        },
      ]);
    });

    it('GET /decks/:deckId/due-cards — should return no more than limit and count them all', async () => {
      await addCard(['second card']);

      const res = await authed(
        request(app.getHttpServer()).get(
          `/decks/${dueDeckId}/due-cards?limit=1`,
        ),
      ).expect(200);

      expect(res.body.cards).toHaveLength(1);
      expect(res.body.total).toBe(2);
    });

    it.each(['0', '51', 'abc', '1.5'])(
      'GET /decks/:deckId/due-cards — should return 400 for limit=%s',
      async (limit) => {
        await authed(
          request(app.getHttpServer()).get(
            `/decks/${dueDeckId}/due-cards?limit=${limit}`,
          ),
        ).expect(400);
      },
    );

    it("GET /decks/:deckId/due-cards — should return 404 for a deck that is not the user's", async () => {
      await authed(
        request(app.getHttpServer()).get(
          '/decks/00000000-0000-7000-8000-000000000000/due-cards',
        ),
      ).expect(404);
    });
  });

  describe('Reviews', () => {
    let reviewDeckId: string;
    let cardId: string;
    let yoId: string;
    let ellosId: string;
    const authed = (req: request.Test) =>
      req.set('Authorization', `Bearer ${accessToken}`);
    const postReview = (card: string, body: unknown, deck = reviewDeckId) =>
      authed(
        request(app.getHttpServer()).post(
          `/decks/${deck}/cards/${card}/reviews`,
        ),
      ).send(body as object);
    const dueCards = async () =>
      (
        await authed(
          request(app.getHttpServer()).get(`/decks/${reviewDeckId}/due-cards`),
        ).expect(200)
      ).body as {
        total: number;
        cards: { id: string; steps: { id: string; show: string }[] }[];
      };

    beforeAll(async () => {
      const deck = await authed(request(app.getHttpServer()).post('/decks'))
        .send({
          name: 'Review Test Deck',
          newCardsPerDay: 20,
          reviewCardsPerDay: 100,
        })
        .expect(201);
      reviewDeckId = deck.body.id;

      const card = await authed(
        request(app.getHttpServer()).post(`/decks/${reviewDeckId}/cards`),
      )
        .send({
          steps: ['yo', 'ellos'].map((label) => ({
            stepTypeVersionId: flashCardVersionId,
            label,
            data: { text: label },
          })),
        })
        .expect(201);
      cardId = card.body.id;
      [yoId, ellosId] = (card.body.steps as { id: string }[]).map(
        (step) => step.id,
      );
    });

    it('POST /decks/:deckId/cards/:cardId/reviews — should reschedule only the step that was rated', async () => {
      const res = await postReview(cardId, {
        steps: [{ stepId: yoId, rating: 'EASY', score: 1 }],
      }).expect(201);

      const [yo, ellos] = res.body.steps;
      expect(yo).toMatchObject({ id: yoId, lastRating: 'EASY', reviewCount: 1 });
      expect(new Date(yo.nextReviewAt).getTime()).toBeGreaterThan(Date.now());
      expect(ellos).toMatchObject({
        id: ellosId,
        lastRating: null,
        nextReviewAt: null,
        reviewCount: 0,
      });
      // "ellos" is still new, so the card has no date yet and stays due.
      expect(res.body.card).toMatchObject({
        id: cardId,
        lastRating: 'EASY',
        nextReviewAt: null,
      });
    });

    it('GET /decks/:deckId/due-cards — should then ask the unrated step and show the rated one as a note', async () => {
      const due = await dueCards();

      expect(due.cards).toHaveLength(1);
      expect(due.cards[0].steps).toMatchObject([
        { id: yoId, show: 'note' },
        { id: ellosId, show: 'ask' },
      ]);
    });

    it('POST /decks/:deckId/cards/:cardId/reviews — should return 400 for a step that is not due, and change nothing', async () => {
      const res = await postReview(cardId, {
        steps: [
          { stepId: yoId, rating: 'GOOD' },
          { stepId: ellosId, rating: 'GOOD' },
        ],
      }).expect(400);

      expect(res.body.message).toBe(`Step ${yoId} is not due yet`);
      expect((await dueCards()).cards[0].steps).toMatchObject([
        { id: yoId, show: 'note' },
        { id: ellosId, show: 'ask' },
      ]);
    });

    it("POST /decks/:deckId/cards/:cardId/reviews — should take the card off the due list once its last step is rated", async () => {
      const res = await postReview(cardId, {
        steps: [{ stepId: ellosId, rating: 'GOOD' }],
      }).expect(201);

      // The card comes back with the soonest of its steps: "ellos", in minutes.
      expect(res.body.card.nextReviewAt).toBe(res.body.steps[1].nextReviewAt);
      expect(res.body.card.lastRating).toBe('GOOD');
      expect(await dueCards()).toMatchObject({ cards: [], total: 0 });
    });

    it('POST /decks/:deckId/cards/:cardId/reviews — should return 400 for a step of another card', async () => {
      const other = await authed(
        request(app.getHttpServer()).post(`/decks/${reviewDeckId}/cards`),
      )
        .send({
          steps: [
            {
              stepTypeVersionId: flashCardVersionId,
              label: 'other',
              data: { text: 'other' },
            },
          ],
        })
        .expect(201);

      const res = await postReview(other.body.id, {
        steps: [{ stepId: ellosId, rating: 'GOOD' }],
      }).expect(400);

      expect(res.body.message).toBe(
        `Step ${ellosId} does not belong to this card`,
      );
    });

    it.each([
      ['no steps', { steps: [] }],
      [
        'a rating that does not exist',
        {
          steps: [
            {
              stepId: '00000000-0000-7000-8000-000000000000',
              rating: 'PERFECT',
            },
          ],
        },
      ],
      [
        'a step id that is not a UUID',
        { steps: [{ stepId: 'x', rating: 'GOOD' }] },
      ],
      ['no body', {}],
    ])(
      'POST /decks/:deckId/cards/:cardId/reviews — should return 400 for %s',
      async (_name, body) => {
        await postReview(cardId, body).expect(400);
      },
    );

    it('POST /decks/:deckId/cards/:cardId/reviews — should return 404 for a card or a deck that does not exist', async () => {
      const body = { steps: [{ stepId: yoId, rating: 'GOOD' }] };
      const missing = '00000000-0000-7000-8000-000000000000';

      await postReview(missing, body).expect(404);
      await postReview(cardId, body, missing).expect(404);
    });
  });

  describe('Malformed ids', () => {
    it('GET /decks/:id — should return 400 for an id that is not a UUID', async () => {
      await request(app.getHttpServer())
        .get('/decks/not-a-uuid')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
    });

    it('GET /decks/:deckId/due-cards — should return 400 for a deck id that is not a UUID', async () => {
      await request(app.getHttpServer())
        .get('/decks/not-a-uuid/due-cards')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
    });

    it('POST /decks/:deckId/cards/:cardId/reviews — should return 400 for a card id that is not a UUID', async () => {
      await request(app.getHttpServer())
        .post(`/decks/${deckId}/cards/abc/reviews`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ steps: [] })
        .expect(400);
    });

    it('GET /decks/:deckId/cards/:id — should return 400 for an id that is not a UUID', async () => {
      await request(app.getHttpServer())
        .get(`/decks/${deckId}/cards/abc`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);
    });
  });

  // ─── Invalid request bodies ──────────────────────────────

  describe('Invalid request bodies', () => {
    const authed = (req: request.Test) =>
      req.set('Authorization', `Bearer ${accessToken}`);
    let ownDeckId: string;

    beforeAll(async () => {
      const res = await authed(
        request(app.getHttpServer()).post('/decks'),
      ).send({
        name: 'Validation deck',
        newCardsPerDay: 5,
        reviewCardsPerDay: 5,
      });
      ownDeckId = (res.body as { id: string }).id;
    });

    it('POST /decks — should return a JSON 400 for malformed JSON', async () => {
      const res = await authed(request(app.getHttpServer()).post('/decks'))
        .set('Content-Type', 'application/json')
        .send('{"name":');

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ statusCode: 400 });
    });

    it.each([
      ['an empty body', {}],
      ['an email that is not a string', { email: 5, password: 'password123' }],
      ['a malformed email', { email: 'nope', password: 'password123' }],
      ['a short password', { email: 'new@example.com', password: 'short' }],
    ])(
      'POST /auth/register — should return 400 for %s',
      async (_case, body) => {
        await request(app.getHttpServer())
          .post('/auth/register')
          .send(body)
          .expect(400);
      },
    );

    it('POST /auth/login — should return 400 for an empty body', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({})
        .expect(400);
    });

    it.each([
      ['an empty body', {}],
      ['missing daily limits', { name: 'x' }],
      [
        'a daily limit that is not a number',
        { name: 'x', newCardsPerDay: 'many', reviewCardsPerDay: 1 },
      ],
      ['a blank name', { name: ' ', newCardsPerDay: 1, reviewCardsPerDay: 1 }],
      [
        'a retention outside 0..1',
        {
          name: 'x',
          newCardsPerDay: 1,
          reviewCardsPerDay: 1,
          fsrsRequestRetention: 1.5,
        },
      ],
    ])('POST /decks — should return 400 for %s', async (_case, body) => {
      await authed(request(app.getHttpServer()).post('/decks'))
        .send(body)
        .expect(400);
    });

    it.each([
      ['an empty body', {}],
      ['only unknown fields', { bogus: 1 }],
      ['a wrong type', { newCardsPerDay: 'many' }],
      ['a null name', { name: null }],
    ])('PATCH /decks/:id — should return 400 for %s', async (_case, body) => {
      await authed(request(app.getHttpServer()).patch(`/decks/${ownDeckId}`))
        .send(body)
        .expect(400);
    });

    it('PATCH /decks/:id — should ignore fields a client must not set', async () => {
      const res = await authed(
        request(app.getHttpServer()).patch(`/decks/${ownDeckId}`),
      )
        .send({
          name: 'Renamed',
          userId: '00000000-0000-7000-8000-000000000000',
          deletedAt: '2020-01-01T00:00:00.000Z',
        })
        .expect(200);

      const deck = res.body as { name: string; deletedAt: string | null };
      expect(deck.name).toBe('Renamed');
      expect(deck.deletedAt).toBeNull();
      // Still owned by, and visible to, the same user
      await authed(
        request(app.getHttpServer()).get(`/decks/${ownDeckId}`),
      ).expect(200);
    });

    it('POST /decks/:deckId/cards — should create an empty card when there is no body', async () => {
      const res = await authed(
        request(app.getHttpServer()).post(`/decks/${ownDeckId}/cards`),
      ).expect(201);

      expect((res.body as { steps: unknown[] }).steps).toEqual([]);
    });

    it('POST /decks/:deckId/cards — should return 400 when the body is not an object', async () => {
      await authed(
        request(app.getHttpServer()).post(`/decks/${ownDeckId}/cards`),
      )
        .send([])
        .expect(400);
    });

    it('PATCH /decks/:id — should clear the description with null', async () => {
      const res = await authed(
        request(app.getHttpServer()).patch(`/decks/${ownDeckId}`),
      )
        .send({ description: null })
        .expect(200);

      expect(
        (res.body as { description: string | null }).description,
      ).toBeNull();
    });

    it('PATCH /decks/:deckId/cards/:id — should return 400 when there is no body', async () => {
      const created = await authed(
        request(app.getHttpServer()).post(`/decks/${ownDeckId}/cards`),
      ).send({ steps: [] });
      const createdId = (created.body as { id: string }).id;

      await authed(
        request(app.getHttpServer()).patch(
          `/decks/${ownDeckId}/cards/${createdId}`,
        ),
      ).expect(400);
    });

    it('DELETE /decks/:id — should hide the deck and its cards', async () => {
      await authed(
        request(app.getHttpServer()).delete(`/decks/${ownDeckId}`),
      ).expect(204);

      await authed(
        request(app.getHttpServer()).get(`/decks/${ownDeckId}`),
      ).expect(404);
      await authed(
        request(app.getHttpServer()).get(`/decks/${ownDeckId}/cards`),
      ).expect(404);
      await authed(
        request(app.getHttpServer()).delete(`/decks/${ownDeckId}`),
      ).expect(404);
    });
  });

  // ─── Auth Guard Tests ────────────────────────────────────

  describe('Auth Guard', () => {
    it('GET /decks — should return 401 without token', async () => {
      await request(app.getHttpServer()).get('/decks').expect(401);
    });

    it('GET /step-types — should return 401 without token', async () => {
      await request(app.getHttpServer()).get('/step-types').expect(401);
    });

    it('GET /decks/:deckId/due-cards — should return 401 without token', async () => {
      await request(app.getHttpServer())
        .get('/decks/some-id/due-cards')
        .expect(401);
    });

    it('POST /decks/:deckId/cards/:cardId/reviews — should return 401 without token', async () => {
      await request(app.getHttpServer())
        .post('/decks/some-id/cards/some-card/reviews')
        .send({ steps: [] })
        .expect(401);
    });

    it('GET /decks/:deckId/cards — should return 401 without token', async () => {
      await request(app.getHttpServer())
        .get('/decks/some-id/cards')
        .expect(401);
    });
  });
});
