import type { CardsPreviewData } from '../../src/contract';
import { createCardsPreview } from './preview';

const VERSION_ID = '01a25bfd-847a-7652-a645-18165e978143';

const shown: CardsPreviewData = {
  deck: null,
  cards: [
    { seed: 7, steps: [{ label: 'Meaning', source: VERSION_ID, data: { front: 'hola', back: 'hello' } }] },
    { seed: 8, steps: [{ label: 'Flashcard', source: VERSION_ID, data: { front: 'adiós', back: 'goodbye' } }] },
  ],
  sources: {
    [VERSION_ID]: {
      name: 'FLASH_CARD_GENERAL',
      code: { html: '', css: '', js: 'function render() {}' },
      saved: { versionId: VERSION_ID, version: 1 },
    },
  },
};
const result = { content: [{ type: 'text', text: "Sent to the user's screen: 2 cards" }], structuredContent: shown };

describe('createCardsPreview', () => {
  let root: HTMLElement;

  /** An error message arriving from the frame that is on screen now. */
  function failInFrame(message: string, source: unknown = root.querySelector('iframe')?.contentWindow): void {
    window.dispatchEvent(
      new MessageEvent('message', { data: { type: 'error', message }, source: source as never, origin: 'null' }),
    );
  }
  const next = (): void => (root.querySelector('button.next') as HTMLButtonElement).click();
  const startOver = (): void => (root.querySelector('button.start-over') as HTMLButtonElement).click();

  beforeEach(() => {
    root = document.createElement('main');
    document.body.replaceChildren(root);
  });

  it('should show the cards a tool result carries', () => {
    createCardsPreview(root, vi.fn()).show(result);

    expect(root.querySelector('h1')?.textContent).toBe('Card preview');
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
  });

  it("should show a failed call's own text, or a general message when it has none", () => {
    const preview = createCardsPreview(root, vi.fn());

    preview.show({ isError: true, content: [{ type: 'text', text: 'cards[0].steps[1]: step type version not found' }] });
    expect(root.textContent).toBe('cards[0].steps[1]: step type version not found');

    preview.show({ isError: true });
    expect(root.textContent).toBe('These cards could not be shown.');
  });

  it('should show the general message, not what the model was told, for a result it cannot read', () => {
    createCardsPreview(root, vi.fn()).show({ ...result, structuredContent: { cards: 'not cards' } });

    expect(root.textContent).toBe('These cards could not be shown.');
  });

  it('should tell the model which step failed and how, as data', async () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    createCardsPreview(root, tellModel).show(result);

    failInFrame('x is not defined');
    await Promise.resolve();

    expect(tellModel).toHaveBeenCalledTimes(1);
    const [text] = tellModel.mock.calls[0] as [string];
    expect(text).toContain('cards[0].steps[0]');
    expect(text).toContain('"x is not defined"');
    expect(text).toContain('as data');
  });

  it('should tell the model every step that failed so far, since it keeps only the last thing it was told', async () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    createCardsPreview(root, tellModel).show(result);

    failInFrame('first');
    next();
    failInFrame('second');
    await Promise.resolve();

    expect(tellModel).toHaveBeenCalledTimes(2);
    const [text] = tellModel.mock.calls[1] as [string];
    expect(text).toContain('cards[0].steps[0]');
    expect(text).toContain('"first"');
    expect(text).toContain('cards[1].steps[0]');
    expect(text).toContain('"second"');
  });

  it('should list a step once, with its latest error, when it fails again after Start over', async () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    createCardsPreview(root, tellModel).show(result);

    failInFrame('the first time');
    startOver();
    failInFrame('the second time');
    await Promise.resolve();

    const [text] = tellModel.mock.calls.at(-1) as [string];
    expect(text.match(/cards\[0\]\.steps\[0\]/g)).toHaveLength(1);
    expect(text).toContain('"the second time"');
    expect(text).not.toContain('the first time');
  });

  it('should tell the model when new cards replace ones it was told had failed', async () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createCardsPreview(root, tellModel);
    preview.show(result);
    failInFrame('from the first cards');

    preview.show(result);
    await Promise.resolve();

    expect(tellModel).toHaveBeenCalledTimes(2);
    const [text] = tellModel.mock.calls[1] as [string];
    expect(text).toBe('A new card preview replaced the one that failed. No step of it has failed so far.');
  });

  it('should say nothing to the model when the cards before had not failed', () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createCardsPreview(root, tellModel);
    preview.show(result);

    preview.show(result);
    preview.cancel();

    expect(tellModel).not.toHaveBeenCalled();
  });

  it('should forget the failures of the cards it showed before', async () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createCardsPreview(root, tellModel);
    preview.show(result);
    failInFrame('from the first cards');

    preview.show(result);
    next();
    failInFrame('from the new cards');
    await Promise.resolve();

    const [text] = tellModel.mock.calls.at(-1) as [string];
    expect(text).not.toContain('from the first cards');
    expect(text).toContain('cards[1].steps[0]');
  });

  it('should carry on when the host will not pass an error to the model', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tellModel = vi.fn().mockRejectedValue(new Error('Method not found'));
    createCardsPreview(root, tellModel).show(result);

    failInFrame('x is not defined');
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());

    // The user still sees the error; nothing was thrown.
    expect(root.querySelector('.step-status')?.textContent).toBe("This step's code failed: x is not defined");
    expect(logged).toHaveBeenCalledWith('Could not pass the error to the model:', 'Method not found');
    logged.mockRestore();
  });

  it('should stop the cards on screen when another result arrives', () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createCardsPreview(root, tellModel);
    preview.show(result);
    const first = root.querySelector('iframe')?.contentWindow;

    preview.show(result);
    failInFrame('from the cards that were replaced', first);

    expect(root.querySelectorAll('iframe')).toHaveLength(1);
    expect(tellModel).not.toHaveBeenCalled();
  });

  it('should stop the cards and say so when the call is cancelled or the host cannot be reached', () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createCardsPreview(root, tellModel);
    preview.show(result);
    const first = root.querySelector('iframe')?.contentWindow;

    preview.cancel();
    expect(root.textContent).toBe('The cards were not loaded.');
    failInFrame('from the cards that were cancelled', first);
    expect(tellModel).not.toHaveBeenCalled();

    preview.unavailable();
    expect(root.textContent).toBe('Could not load the card preview.');
  });
});
