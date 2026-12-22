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

/** One card's review, as submit_review takes it. */
export interface ReviewToSave {
  deckId: string;
  cardId: string;
  steps: { stepId: string; rating: string; score?: number }[];
}

/** What the view needs from the host, each of which a host may refuse. */
export interface StudyHost {
  /** Hands the model a line of text. */
  tellModel(text: string): Promise<unknown>;
  /** Calls submit_review on the server and gives back its result. */
  saveReview(review: ReviewToSave): Promise<ToolResult>;
}

const toReview = (deckId: string, { cardId, steps }: CardRatings): ReviewToSave => ({
  deckId,
  cardId,
  steps: steps.map(({ stepId, rating, score }) => (score === null ? { stepId, rating } : { stepId, rating, score })),
});

/**
 * What the model is told when the view could not save ratings itself: every
 * card still to save, because the model keeps only the last thing a view told
 * it. Ids and ratings only, as submit_review takes them; none of it is the
 * user's text.
 */
export function ratingsForModel(reviews: ReviewToSave[]): string {
  return (
    'The user rated these cards in the study view, which could not save them itself. Save each one with ' +
    `submit_review exactly as rated, unless you have saved it already: ${reviews.map((review) => JSON.stringify(review)).join(' ')}`
  );
}

/** What the model is told when the view saved reviews itself, so that it does not save them again. */
export function savedForModel(cardIds: string[], shown: number, total: number): string {
  const left = total - cardIds.length;
  return (
    `The study view saved the reviews of ${cardIds.length} of the ${shown} cards it shows, as the user rated them: ` +
    `${JSON.stringify(cardIds)}. Do not call submit_review for these cards. ` +
    (left > 0 ? `${left} of the deck's due cards are not reviewed yet.` : 'Every card that was due is reviewed.')
  );
}

const GENERAL_SAVE_ERROR = 'the review could not be saved';

/**
 * The study view, apart from the connection to the host, so it can be tested
 * without one.
 */
export function createStudy(root: HTMLElement, host: StudyHost): Study {
  let stopCards = (): void => undefined;
  // The cards saved from here, and the ones handed to the model instead.
  let savedIds: string[] = [];
  let handedOver = new Map<string, ReviewToSave>();

  const stop = (): void => {
    stopCards();
    stopCards = () => undefined;
    savedIds = [];
    handedOver = new Map();
  };

  const showMessage = (text: string): void => {
    stop();
    renderMessage(root, text);
  };

  // What the model hears is extra: the user's screen says what happened either way.
  const tell = (text: string): void => {
    host.tellModel(text).catch((error: unknown) => {
      console.error('Could not tell the model:', error instanceof Error ? error.message : 'unknown error');
    });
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
        onCardRated: async (ratings) => {
          const review = toReview(study.deck.id, ratings);
          let answer: ToolResult;
          try {
            answer = await host.saveReview(review);
          } catch {
            // This app does not let a view call a tool: the model saves instead.
            handedOver.set(review.cardId, review);
            await host.tellModel(ratingsForModel([...handedOver.values()]));
            return 'handed-over';
          }
          // The server refused the review, and says why in words meant to be read.
          if (answer.isError) throw new Error(resultText(answer) ?? GENERAL_SAVE_ERROR);

          savedIds = [...savedIds, review.cardId];
          tell(savedForModel(savedIds, study.cards.length, study.total));
          return 'saved';
        },
      });
    },
    cancel: () => showMessage('The cards were not loaded.'),
    unavailable: () => showMessage('Could not load the study view.'),
  };
}
