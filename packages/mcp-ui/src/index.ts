import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export * from './contract.js';

/**
 * Importing this file reads the built page. Code that needs only the URI,
 * MIME type or types imports '@repo/mcp-ui/contract' instead.
 *
 * The cards view as one self-contained HTML document (script and styles
 * inlined), built by `vite build` next to this file. Read once at load, so a
 * missing build fails at startup rather than on the first request.
 */
export const CARDS_VIEW_HTML: string = readFileSync(
  join(__dirname, 'views', 'cards', 'index.html'),
  'utf8',
);

/** The inner frame trial's page. Throwaway: not for merging. */
export const SPIKE_VIEW_HTML: string = readFileSync(
  join(__dirname, 'views', 'spike', 'index.html'),
  'utf8',
);
