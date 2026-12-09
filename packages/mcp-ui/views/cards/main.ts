import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { errorText, renderCards, renderMessage, toCardsViewData } from './render';

type HostContext = ReturnType<App['getHostContext']>;

const root = document.getElementById('root') as HTMLElement;
const app = new App({ name: 'Spaced Rep cards', version: '0.1.0' });

function applyHostContext(context: HostContext): void {
  if (context?.theme) applyDocumentTheme(context.theme);
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context?.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
}

function show(result: { content?: unknown; structuredContent?: unknown; isError?: boolean }): void {
  const data = result.isError ? null : toCardsViewData(result.structuredContent);
  if (!data) {
    renderMessage(root, errorText(result));
    return;
  }
  renderCards(root, data, { onRefresh: () => refresh(data.deck.id) });
}

/** Asks the host to call list_cards again; the host adds the user's token. */
async function refresh(deckId: string): Promise<void> {
  try {
    show(await app.callServerTool({ name: 'list_cards', arguments: { deckId } }));
  } catch (error) {
    console.error('list_cards failed:', error instanceof Error ? error.message : 'unknown error');
    renderMessage(root, 'Could not refresh the cards. Try again.');
  }
}

// Handlers go on before connect() so the first tool result is not missed.
app.ontoolresult = show;
app.onhostcontextchanged = applyHostContext;
app.ontoolcancelled = () => renderMessage(root, 'The cards were not loaded.');

try {
  await app.connect();
  applyHostContext(app.getHostContext());
} catch (error) {
  console.error('Could not connect to the host:', error instanceof Error ? error.message : 'unknown error');
  renderMessage(root, 'Could not load the cards view.');
}
