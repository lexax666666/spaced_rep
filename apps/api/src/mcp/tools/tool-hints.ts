import type { ToolAnnotations } from '@modelcontextprotocol/server';

/** A tool that only reads the user's own data: a client may run it without asking. */
export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/**
 * A tool that changes nothing, but whose view runs code a user or a model
 * wrote. That code cannot reach the app or the user's session; a browser
 * still leaves it ways to signal the outside, so the tool is not marked as
 * staying inside the app.
 */
export const READS_AND_RUNS_CODE: ToolAnnotations = {
  ...READ_ONLY,
  openWorldHint: true,
};

/** A tool that adds something and removes nothing. Calling it twice adds twice. */
export const WRITES: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
