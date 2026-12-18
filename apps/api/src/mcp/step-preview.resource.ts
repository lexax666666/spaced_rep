import { McpController, Resource } from '@rekog/mcp-nest';
import type { ReadResourceResult } from '@modelcontextprotocol/server';
import { MCP_APP_MIME_TYPE, STEP_PREVIEW_HTML, STEP_PREVIEW_URI } from '@repo/mcp-ui';
import { VIEW_META, viewPage } from './view-resource';

/**
 * The MCP Apps view preview_step points at. The page runs a step type's code,
 * which a user or a model wrote, in a frame of its own inside the page: that
 * code cannot reach the page, the host, or the user's session.
 */
@McpController()
export class StepPreviewResource {
  @Resource({
    uri: STEP_PREVIEW_URI,
    name: 'step_preview',
    title: 'Step preview',
    description: 'Shows one step, drawn by its step type in a sandboxed frame. Used by preview_step.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: VIEW_META,
  })
  read(): ReadResourceResult {
    return viewPage(STEP_PREVIEW_URI, STEP_PREVIEW_HTML);
  }
}
