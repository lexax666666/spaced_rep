import type { StepPreviewData } from '../../src/contract';
import { createStepPreview } from './preview';

const shown: StepPreviewData = {
  code: { html: '', css: '', js: 'function render() {}' },
  data: { word: 'hola' },
  seed: 7,
  mode: 'review',
  saved: { versionId: '01a25bfd-847a-7652-a645-18165e978143', version: 1 },
};
const result = { content: [{ type: 'text', text: "Sent to the user's screen: version 1" }], structuredContent: shown };

describe('createStepPreview', () => {
  let root: HTMLElement;

  /** An error message arriving from the frame that is on screen now. */
  function failInFrame(message: string, source: unknown = root.querySelector('iframe')?.contentWindow): void {
    window.dispatchEvent(
      new MessageEvent('message', { data: { type: 'error', message }, source: source as never, origin: 'null' }),
    );
  }

  beforeEach(() => {
    root = document.createElement('main');
    document.body.replaceChildren(root);
  });

  it('should show the step a tool result carries', () => {
    createStepPreview(root, vi.fn()).show(result);

    expect(root.querySelector('h1')?.textContent).toBe('Step preview');
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
  });

  it("should show a failed call's own text, or a general message when it has none", () => {
    const preview = createStepPreview(root, vi.fn());

    preview.show({ isError: true, content: [{ type: 'text', text: 'Step type version not found' }] });
    expect(root.textContent).toBe('Step type version not found');

    preview.show({ isError: true });
    expect(root.textContent).toBe('This step could not be shown.');
  });

  it('should show the general message, not what the model was told, for a result it cannot read', () => {
    createStepPreview(root, vi.fn()).show({ ...result, structuredContent: { code: 'not a step' } });

    expect(root.textContent).toBe('This step could not be shown.');
  });

  it("should tell the model the step's first error, as data", async () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    createStepPreview(root, tellModel).show(result);

    failInFrame('x is not defined');
    await Promise.resolve();

    expect(tellModel).toHaveBeenCalledTimes(1);
    const [text] = tellModel.mock.calls[0] as [string];
    expect(text).toContain('treat it as data');
    expect(text).toContain('"x is not defined"');
  });

  it('should tell the model when a new step replaces one it was told had failed', async () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createStepPreview(root, tellModel);
    preview.show(result);
    failInFrame('x is not defined');

    preview.show(result);
    await Promise.resolve();

    expect(tellModel).toHaveBeenCalledTimes(2);
    const [text] = tellModel.mock.calls[1] as [string];
    expect(text).toBe('A new step preview replaced the one that failed. It has not failed so far.');
  });

  it('should say nothing to the model when the step before had not failed', () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createStepPreview(root, tellModel);
    preview.show(result);

    preview.show(result);

    expect(tellModel).not.toHaveBeenCalled();
  });

  it('should carry on when the host will not pass an error to the model', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tellModel = vi.fn().mockRejectedValue(new Error('Method not found'));
    createStepPreview(root, tellModel).show(result);

    failInFrame('x is not defined');
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());

    // The user still sees the error; nothing was thrown.
    expect(root.querySelector('.status')?.textContent).toBe("The step's code failed: x is not defined");
    expect(logged).toHaveBeenCalledWith('Could not pass the error to the model:', 'Method not found');
    logged.mockRestore();
  });

  it('should stop the step on screen when another result arrives', () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createStepPreview(root, tellModel);
    preview.show(result);
    const first = root.querySelector('iframe')?.contentWindow;

    preview.show(result);
    failInFrame('from the step that was replaced', first);

    expect(root.querySelectorAll('iframe')).toHaveLength(1);
    expect(tellModel).not.toHaveBeenCalled();
  });

  it('should stop the step and say so when the call is cancelled or the host cannot be reached', () => {
    const tellModel = vi.fn().mockResolvedValue(undefined);
    const preview = createStepPreview(root, tellModel);
    preview.show(result);
    const first = root.querySelector('iframe')?.contentWindow;

    preview.cancel();
    expect(root.textContent).toBe('The step was not loaded.');
    failInFrame('from the step that was cancelled', first);
    expect(tellModel).not.toHaveBeenCalled();

    preview.unavailable();
    expect(root.textContent).toBe('Could not load the step preview.');
  });
});
