import { z } from 'zod';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

/**
 * The two inputs of a paged list. The cursor is the id of the last row of
 * the page before; the data layer continues after the place that row holds
 * in the list's order.
 */
export const pageParams = {
  cursor: z
    .uuid()
    .optional()
    .describe('nextCursor from the page before; leave out for the first page'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .describe(`How many to return (default ${DEFAULT_PAGE_SIZE}, at most ${MAX_PAGE_SIZE})`),
};

export interface Page<T> {
  items: T[];
  /** Pass as `cursor` for the next page; null on the last page. */
  nextCursor: string | null;
}

/**
 * Turns the `limit + 1` rows a DAO fetched into a page: the extra row is
 * dropped, and only tells that another page exists.
 */
export function toPage<T extends { id: string }>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
}
