import { App } from '@modelcontextprotocol/ext-apps';
import { applyHostContext } from '../shared/host';
import { createCardsPreview } from './preview';

const app = new App({ name: 'Spaced Rep card preview', version: '0.1.0' });
const preview = createCardsPreview(document.getElementById('root') as HTMLElement, (text) =>
  app.updateModelContext({ content: [{ type: 'text', text }] }),
);

// Handlers go on before connect() so the first tool result is not missed.
app.ontoolresult = preview.show;
app.onhostcontextchanged = applyHostContext;
app.ontoolcancelled = preview.cancel;

try {
  await app.connect();
  applyHostContext(app.getHostContext());
} catch (error) {
  console.error('Could not connect to the host:', error instanceof Error ? error.message : 'unknown error');
  preview.unavailable();
}
