import { renderMessage, resultText } from '../shared/dom';
import { type StepFailure, failuresForModel, renderCardsPreview, toCardsPreviewData } from './render';

/** A tool call's result, as far as this view reads it. */
export interface ToolResult {
  content?: unknown;
  structuredContent?: unknown;
  isError?: boolean;
}

/** What the view does when the host tells it something. */
export interface CardsPreview {
  /** A preview_cards result arrived: show its cards, in place of any on screen. */
  show(result: ToolResult): void;
  /** The call was cancelled before it gave a result. */
  cancel(): void;
  /** The host could not be reached at all. */
  unavailable(): void;
}

const GENERAL_ERROR = 'These cards could not be shown.';
const REPLACED = 'A new card preview replaced the one that failed. No step of it has failed so far.';

/**
 * The card preview, apart from the connection to the host, so it can be
 * tested without one. tellModel hands the model a line of text, and may
 * refuse: a host need not take one.
 */
export function createCardsPreview(
  root: HTMLElement,
  tellModel: (text: string) => Promise<unknown>,
): CardsPreview {
  let stopCards = (): void => undefined;
  // The steps of the cards on screen that failed, each once, newest error kept.
  let failures: StepFailure[] = [];

  const tell = (text: string): void => {
    tellModel(text).catch((error: unknown) => {
      console.error(
        'Could not pass the error to the model:',
        error instanceof Error ? error.message : 'unknown error',
      );
    });
  };

  // The model learns which step failed and why, so it can fix cards or code
  // it wrote without the user copying the error over. It keeps only the last
  // thing it was told, so each time it is told of the failures so far. The
  // user sees the error under the step either way.
  const passOn = (failure: StepFailure): void => {
    failures = [
      ...failures.filter((known) => known.card !== failure.card || known.step !== failure.step),
      failure,
    ];
    tell(failuresForModel(failures));
  };

  const stop = (): void => {
    stopCards();
    stopCards = () => undefined;
    failures = [];
  };

  const showMessage = (text: string): void => {
    stop();
    renderMessage(root, text);
  };

  return {
    show(result) {
      if (result.isError) {
        showMessage(resultText(result) ?? GENERAL_ERROR);
        return;
      }
      const preview = toCardsPreviewData(result.structuredContent);
      if (!preview) {
        // The result's text is what the model was told, not a reason to show.
        showMessage(GENERAL_ERROR);
        return;
      }
      // What the model was last told is about cards that are gone now.
      const hadFailed = failures.length > 0;
      stop();
      if (hadFailed) tell(REPLACED);
      stopCards = renderCardsPreview(root, preview, { onError: passOn });
    },
    cancel: () => showMessage('The cards were not loaded.'),
    unavailable: () => showMessage('Could not load the card preview.'),
  };
}
