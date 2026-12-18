import { renderMessage, resultText } from '../shared/dom';
import { errorForModel, renderPreview, toStepPreviewData } from './render';

/** A tool call's result, as far as this view reads it. */
export interface ToolResult {
  content?: unknown;
  structuredContent?: unknown;
  isError?: boolean;
}

/** What the view does when the host tells it something. */
export interface StepPreview {
  /** A preview_step result arrived: show its step, in place of any on screen. */
  show(result: ToolResult): void;
  /** The call was cancelled before it gave a result. */
  cancel(): void;
  /** The host could not be reached at all. */
  unavailable(): void;
}

const GENERAL_ERROR = 'This step could not be shown.';
const REPLACED = 'A new step preview replaced the one that failed. It has not failed so far.';

/**
 * The step preview, apart from the connection to the host, so it can be
 * tested without one. tellModel hands the model a line of text, and may
 * refuse: a host need not take one.
 */
export function createStepPreview(
  root: HTMLElement,
  tellModel: (text: string) => Promise<unknown>,
): StepPreview {
  let stopStep = (): void => undefined;

  // Whether the model was told that the step on screen failed.
  let hasFailed = false;

  const tell = (text: string): void => {
    tellModel(text).catch((error: unknown) => {
      console.error(
        'Could not pass the error to the model:',
        error instanceof Error ? error.message : 'unknown error',
      );
    });
  };

  // The model learns why the step failed, so it can fix code it wrote without
  // the user copying the error over. It keeps the last thing it was told, so
  // it is told again when a new step replaces one that failed. The user sees
  // the error under the step either way.
  const passOn = (message: string): void => {
    hasFailed = true;
    tell(errorForModel(message));
  };

  const showMessage = (text: string): void => {
    stopStep();
    stopStep = () => undefined;
    hasFailed = false;
    renderMessage(root, text);
  };

  return {
    show(result) {
      if (result.isError) {
        showMessage(resultText(result) ?? GENERAL_ERROR);
        return;
      }
      const preview = toStepPreviewData(result.structuredContent);
      if (!preview) {
        // The result's text is what the model was told, not a reason to show.
        showMessage(GENERAL_ERROR);
        return;
      }
      stopStep();
      if (hasFailed) tell(REPLACED);
      hasFailed = false;
      stopStep = renderPreview(root, preview, { onError: passOn });
    },
    cancel: () => showMessage('The step was not loaded.'),
    unavailable: () => showMessage('Could not load the step preview.'),
  };
}
