import { McpController, Resource } from '@rekog/mcp-nest';
import type { ReadResourceResult } from '@modelcontextprotocol/server';
import {
  MCP_APP_MIME_TYPE,
  STUDY_VIEW_HTML,
  STUDY_VIEW_URI,
} from '@repo/mcp-ui';
import { VIEW_META, viewPage } from './view-resource';

/**
 * The MCP Apps view study_cards points at. The page runs step types' code,
 * which a user or a model wrote, in frames of their own inside the page: that
 * code cannot reach the page, the host, or the user's session.
 */
@McpController()
export class StudyViewResource {
  @Resource({
    uri: STUDY_VIEW_URI,
    name: 'study',
    title: 'Study',
    description:
      "Plays a deck's due cards, each step drawn by its step type in a sandboxed frame. Used by study_cards.",
    mimeType: MCP_APP_MIME_TYPE,
    _meta: VIEW_META,
  })
  read(): ReadResourceResult {
    return viewPage(STUDY_VIEW_URI, STUDY_VIEW_HTML);
  }
}
