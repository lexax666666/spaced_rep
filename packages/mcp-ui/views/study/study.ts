import { renderMessage, resultText } from '../shared/dom';
import { type CardRatings, renderStudy, toStudyData } from './render';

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

/**
 * What the model is told when the user has rated cards: every card rated so
 * far, because the model keeps only the last thing a view told it. Ids and
 * ratings only, as submit_review takes them; none of it is the user's text.
 */
export function ratingsForModel(deckId: string, rated: CardRatings[]): string {
  const reviews = rated.map(({ cardId, steps }) =>
    JSON.stringify({
      deckId,
      cardId,
      steps: steps.map(({ stepId, rating, score }) => (score === null ? { stepId, rating } : { stepId, rating, score })),
    }),
  );
  return (
    'The user rated these cards in the study view. Save each one with submit_review exactly as rated, ' +
    `unless you have saved it already: ${reviews.join(' ')}`
  );
}

/**
 * The study view, apart from the connection to the host, so it can be tested
 * without one. tellModel hands the model a line of text, and may refuse: a
 * host need not take one.
 */
export function createStudy(root: HTMLElement, tellModel: (text: string) => Promise<unknown>): Study {
  let stopCards = (): void => undefined;
  // The cards rated on screen, by card id, each with its newest ratings.
  let rated = new Map<string, CardRatings>();

  const stop = (): void => {
    stopCards();
    stopCards = () => undefined;
    rated = new Map();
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
      stopCards = renderStudy(root, study, {
        onCardRated: (ratings) => {
          rated.set(ratings.cardId, ratings);
          return tellModel(ratingsForModel(study.deck.id, [...rated.values()]));
        },
      });
    },
    cancel: () => showMessage('The cards were not loaded.'),
    unavailable: () => showMessage('Could not load the study view.'),
  };
}
