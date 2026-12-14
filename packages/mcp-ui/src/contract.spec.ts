import { RESOURCE_MIME_TYPE, RESOURCE_URI_META_KEY } from '@modelcontextprotocol/ext-apps';
import { CARDS_VIEW_URI, MCP_APP_MIME_TYPE, STEP_PREVIEW_URI } from './contract';

describe('contract', () => {
  it('should use the MIME type MCP Apps hosts look for', () => {
    expect(MCP_APP_MIME_TYPE).toBe(RESOURCE_MIME_TYPE);
  });

  it('should name each view with a ui:// URI of its own', () => {
    expect(CARDS_VIEW_URI).toMatch(/^ui:\/\//);
    expect(STEP_PREVIEW_URI).toMatch(/^ui:\/\//);
    expect(STEP_PREVIEW_URI).not.toBe(CARDS_VIEW_URI);
    expect(RESOURCE_URI_META_KEY).toBe('ui/resourceUri');
  });
});
