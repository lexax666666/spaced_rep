import { renderMessage, resultText } from '../shared/dom';
import { renderStudy, toStudyData } from './render';

/** A tool call's result, as far as this view reads it. */
export interface ToolResult {
  content?: unknown;
  structuredContent?: unknown;
  isError?: boolean;
}

/** What the view does when the host tells it something. */
export interface Study {
  /** A study_cards result arrived: show its cards, in place of any on screen. */
  show(result: ToolResult): void;
  /** The call was cancelled before it gave a result. */
  cancel(): void;
  /** The host could not be reached at all. */
  unavailable(): void;
}

const GENERAL_ERROR = 'These cards could not be shown.';

/** The study view, apart from the connection to the host, so it can be tested without one. */
export function createStudy(root: HTMLElement): Study {
  let stopCards = (): void => undefined;

  const stop = (): void => {
    stopCards();
    stopCards = () => undefined;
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
      const study = toStudyData(result.structuredContent);
      if (!study) {
        // The result's text is what the model was told, not a reason to show.
        showMessage(GENERAL_ERROR);
        return;
      }
      stop();
      stopCards = renderStudy(root, study);
    },
    cancel: () => showMessage('The cards were not loaded.'),
    unavailable: () => showMessage('Could not load the study view.'),
  };
}
