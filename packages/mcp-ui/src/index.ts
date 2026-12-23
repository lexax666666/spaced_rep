import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export * from './contract.js';

/**
 * Importing this file reads the built pages. Code that needs only the URIs,
 * MIME type or types imports '@repo/mcp-ui/contract' instead.
 *
 * Each view is one self-contained HTML document (script and styles inlined),
 * built by Vite next to this file. Read once at load, so a missing build
 * fails at startup rather than on the first request.
 */
const readView = (name: string): string =>
  readFileSync(join(__dirname, 'views', name, 'index.html'), 'utf8');

/** The page list_cards shows. */
export const CARDS_VIEW_HTML: string = readView('cards');

/** The page preview_step shows. */
export const STEP_PREVIEW_HTML: string = readView('step-preview');

/** The page preview_cards shows. */
export const CARDS_PREVIEW_HTML: string = readView('cards-preview');

/** The page study_cards shows. */
export const STUDY_VIEW_HTML: string = readView('study');
