import { RESOURCE_MIME_TYPE, RESOURCE_URI_META_KEY } from '@modelcontextprotocol/ext-apps';
import { CARDS_VIEW_URI, MCP_APP_MIME_TYPE } from './contract';

describe('contract', () => {
  it('should use the MIME type MCP Apps hosts look for', () => {
    expect(MCP_APP_MIME_TYPE).toBe(RESOURCE_MIME_TYPE);
  });

  it('should name the view with a ui:// URI', () => {
    expect(CARDS_VIEW_URI).toMatch(/^ui:\/\//);
    expect(RESOURCE_URI_META_KEY).toBe('ui/resourceUri');
  });
});
