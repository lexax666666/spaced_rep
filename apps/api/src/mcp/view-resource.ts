import type { ReadResourceResult } from '@modelcontextprotocol/server';
import { MCP_APP_MIME_TYPE } from '@repo/mcp-ui/contract';

/**
 * What every view says about itself. No outside domains: a view's page has
 * everything inlined and fetches nothing, and it may not put a page from
 * elsewhere in a frame.
 */
export const VIEW_META = {
  ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true },
};

/** What reading a view's resource answers: its one HTML page. */
export function viewPage(uri: string, html: string): ReadResourceResult {
  return {
    contents: [{ uri, mimeType: MCP_APP_MIME_TYPE, text: html, _meta: VIEW_META }],
  };
}
