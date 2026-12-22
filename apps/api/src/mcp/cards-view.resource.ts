import { McpController, Resource } from '@rekog/mcp-nest';
import type { ReadResourceResult } from '@modelcontextprotocol/server';
import { CARDS_VIEW_HTML, CARDS_VIEW_URI, MCP_APP_MIME_TYPE } from '@repo/mcp-ui';
import { VIEW_META, viewPage } from './view-resource';

/**
 * The MCP Apps view list_cards points at: one HTML page, built by
 * @repo/mcp-ui, that the host shows in a sandboxed iframe and sends the tool
 * result to. Everything is inlined, so its CSP needs no outside domains.
 */
@McpController()
export class CardsViewResource {
  @Resource({
    uri: CARDS_VIEW_URI,
    name: 'cards_view',
    title: 'Cards view',
    description: "Shows a deck's cards as flip cards. Used by list_cards.",
    mimeType: MCP_APP_MIME_TYPE,
    _meta: VIEW_META,
  })
  read(): ReadResourceResult {
    return viewPage(CARDS_VIEW_URI, CARDS_VIEW_HTML);
  }
}
