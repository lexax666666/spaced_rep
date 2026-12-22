import type { ToolAnnotations } from '@modelcontextprotocol/server';

/** A tool that only reads the user's own data: a client may run it without asking. */
export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** A tool that adds something and removes nothing. Calling it twice adds twice. */
export const WRITES: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
