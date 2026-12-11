import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type { CardsViewData } from '../../src/contract';
import { latestOnly } from './latest';
import { addPage, errorText, renderCards, renderMessage, toCardsViewData } from './render';

type HostContext = ReturnType<App['getHostContext']>;

const root = document.getElementById('root') as HTMLElement;
const app = new App({ name: 'Spaced Rep cards', version: '0.1.0' });
// A result from the host, a refresh and a Show more can overlap; only the
// one started last may draw.
const begin = latestOnly();

function applyHostContext(context: HostContext): void {
  if (context?.theme) applyDocumentTheme(context.theme);
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context?.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
}

type ToolResult = { content?: unknown; structuredContent?: unknown; isError?: boolean };

const readCards = (result: ToolResult): CardsViewData | null =>
  result.isError ? null : toCardsViewData(result.structuredContent);

/** Draws the cards, with the buttons that ask the host for more. */
function draw(data: CardsViewData, notice?: string): void {
  renderCards(root, data, {
    onRefresh: () => refresh(data.deck.id),
    onShowMore: () => showMore(data),
    notice,
  });
}

function show(result: ToolResult): void {
  begin();
  const data = readCards(result);
  if (!data) {
    renderMessage(root, errorText(result));
    return;
  }
  draw(data);
}

/** Asks the host to call list_cards again; the host adds the user's token. */
async function refresh(deckId: string): Promise<void> {
  const isLatest = begin();
  try {
    const result = await app.callServerTool({ name: 'list_cards', arguments: { deckId } });
    if (isLatest()) show(result);
  } catch (error) {
    console.error('list_cards failed:', error instanceof Error ? error.message : 'unknown error');
    if (isLatest()) renderMessage(root, 'Could not refresh the cards. Try again.');
  }
}

/** Fetches the page after the cards on screen and adds it under them. */
async function showMore(shown: CardsViewData): Promise<void> {
  const failed = 'Could not load more cards. Try again.';
  const isLatest = begin();
  try {
    const next = readCards(
      await app.callServerTool({
        name: 'list_cards',
        arguments: { deckId: shown.deck.id, cursor: shown.nextCursor },
      }),
    );
    // A refresh or a new result arrived meanwhile: what is on screen is newer.
    if (!isLatest()) return;
    // On a failure the cards already on screen stay.
    draw(next ? addPage(shown, next) : shown, next ? undefined : failed);
  } catch (error) {
    console.error('list_cards failed:', error instanceof Error ? error.message : 'unknown error');
    if (isLatest()) draw(shown, failed);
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
