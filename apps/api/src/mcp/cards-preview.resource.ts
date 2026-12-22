import { McpController, Resource } from '@rekog/mcp-nest';
import type { ReadResourceResult } from '@modelcontextprotocol/server';
import { CARDS_PREVIEW_HTML, CARDS_PREVIEW_URI, MCP_APP_MIME_TYPE } from '@repo/mcp-ui';
import { VIEW_META, viewPage } from './view-resource';

/**
 * The MCP Apps view preview_cards points at. The page runs step types' code,
 * which a user or a model wrote, in frames of their own inside the page: that
 * code cannot reach the page, the host, or the user's session.
 */
@McpController()
export class CardsPreviewResource {
  @Resource({
    uri: CARDS_PREVIEW_URI,
    name: 'cards_preview',
    title: 'Card preview',
    description:
      'Plays cards before they are saved, each step drawn by its step type in a sandboxed frame. Used by preview_cards.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: VIEW_META,
  })
  read(): ReadResourceResult {
    return viewPage(CARDS_PREVIEW_URI, CARDS_PREVIEW_HTML);
  }
}
