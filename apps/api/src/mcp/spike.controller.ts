import { Inject } from '@nestjs/common';
import { McpController, Resource, Tool } from '@rekog/mcp-nest';
import type { ReadResourceResult } from '@modelcontextprotocol/server';
import { MCP_APP_MIME_TYPE, SPIKE_VIEW_HTML } from '@repo/mcp-ui';
import { SPIKE_VIEW_URI } from '@repo/mcp-ui/contract';
import { z } from 'zod';
import { READ_ONLY } from './tools/tool-hints';

// The same as the cards view: no outside domains.
const VIEW_META = { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } };

/**
 * A throwaway trial for the step preview, not for merging: a tool whose view
 * opens an inner sandboxed frame and reports what the host lets it do.
 */
@McpController()
export class SpikeController {
  // The token mcp.module.ts provides; named here by its text, since that
  // file imports this one.
  constructor(@Inject('PUBLIC_URL') private readonly publicUrl: string) {}

  @Tool({
    name: 'try_inner_frame',
    title: 'Try Inner Frame',
    description:
      'A trial, not a feature: shows a small page that checks whether this app can run code in an inner ' +
      'sandboxed frame. Call it when the user asks to run the inner frame trial.',
    outputSchema: z.object({ apiOrigin: z.string() }),
    annotations: READ_ONLY,
    _meta: { ui: { resourceUri: SPIKE_VIEW_URI }, 'ui/resourceUri': SPIKE_VIEW_URI },
  })
  tryInnerFrame() {
    return { apiOrigin: this.publicUrl };
  }

  @Resource({
    uri: SPIKE_VIEW_URI,
    name: 'inner_frame_trial',
    title: 'Inner frame trial',
    description: 'Checks what an inner sandboxed frame may do. Used by try_inner_frame.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: VIEW_META,
  })
  read(): ReadResourceResult {
    return {
      contents: [{ uri: SPIKE_VIEW_URI, mimeType: MCP_APP_MIME_TYPE, text: SPIKE_VIEW_HTML, _meta: VIEW_META }],
    };
  }
}
