import { z } from 'zod';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, pageParams, toPage } from './pagination';

const rows = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `id-${index + 1}` }));

describe('toPage', () => {
  it('should return every row and no cursor on the last page', () => {
    expect(toPage(rows(2), 3)).toEqual({ items: rows(2), nextCursor: null });
  });

  it('should return no cursor when the rows exactly fill the page', () => {
    expect(toPage(rows(3), 3)).toEqual({ items: rows(3), nextCursor: null });
  });

  it('should drop the extra row and point the cursor at the last one kept', () => {
    expect(toPage(rows(4), 3)).toEqual({ items: rows(3), nextCursor: 'id-3' });
  });

  it('should return an empty page for no rows', () => {
    expect(toPage([], 3)).toEqual({ items: [], nextCursor: null });
  });
});

describe('pageParams', () => {
  const schema = z.object(pageParams);

  it('should default to the first page of the default size', () => {
    expect(schema.parse({})).toEqual({ limit: DEFAULT_PAGE_SIZE });
  });

  it('should accept a cursor and a limit up to the maximum', () => {
    const cursor = '019b0000-0000-7000-8000-000000000001';
    expect(schema.parse({ cursor, limit: MAX_PAGE_SIZE })).toEqual({ cursor, limit: MAX_PAGE_SIZE });
  });

  it('should refuse a limit over the maximum, and a cursor that is not an id', () => {
    expect(schema.safeParse({ limit: MAX_PAGE_SIZE + 1 }).success).toBe(false);
    expect(schema.safeParse({ limit: 0 }).success).toBe(false);
    expect(schema.safeParse({ cursor: 'next' }).success).toBe(false);
  });
});
