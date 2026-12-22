import { Test, TestingModule } from '@nestjs/testing';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { users } from '@repo/db';
import { IdempotencyKeysDao } from './idempotency-keys.dao';
import { DRIZZLE_DB } from '../db/database.module';
import { isUniqueViolation } from '../common/db-errors';
import { clearAllTables, getTestDatabase } from '../test/test-helpers';

describe('IdempotencyKeysDao', () => {
  let dao: IdempotencyKeysDao;
  let db: NodePgDatabase;
  let userId: string;
  let otherUserId: string;

  beforeAll(() => {
    db = getTestDatabase();
  });

  beforeEach(async () => {
    await clearAllTables(db);
    const inserted = await db
      .insert(users)
      .values([{ email: 'me@example.com' }, { email: 'other@example.com' }])
      .returning();
    userId = inserted[0].id;
    otherUserId = inserted[1].id;

    const module: TestingModule = await Test.createTestingModule({
      providers: [IdempotencyKeysDao, { provide: DRIZZLE_DB, useValue: db }],
    }).compile();
    dao = module.get<IdempotencyKeysDao>(IdempotencyKeysDao);
  });

  const saved = (key: string, owner = userId) => ({
    userId: owner,
    key,
    requestHash: 'hash-1',
    response: { cards: 2 },
  });

  it('should find what was saved under a key', async () => {
    await dao.insert(saved('retry-1'));

    expect(await dao.find(userId, 'retry-1')).toMatchObject({
      requestHash: 'hash-1',
      response: { cards: 2 },
    });
  });

  it('should find nothing for a key that was never used', async () => {
    expect(await dao.find(userId, 'never')).toBeNull();
  });

  it('should keep each user their own keys', async () => {
    await dao.insert(saved('shared-name'));

    expect(await dao.find(otherUserId, 'shared-name')).toBeNull();
    await dao.insert(saved('shared-name', otherUserId));
    expect(await dao.find(otherUserId, 'shared-name')).not.toBeNull();
  });

  it('should refuse the same key twice for one user', async () => {
    await dao.insert(saved('once'));

    const second = await dao.insert(saved('once')).catch((error: unknown) => error);

    expect(isUniqueViolation(second)).toBe(true);
  });

  it('should write nothing when its transaction is rolled back', async () => {
    await db
      .transaction(async (tx) => {
        await dao.insert(saved('rolled-back'), tx);
        throw new Error('the save failed');
      })
      .catch(() => undefined);

    expect(await dao.find(userId, 'rolled-back')).toBeNull();
  });
});
