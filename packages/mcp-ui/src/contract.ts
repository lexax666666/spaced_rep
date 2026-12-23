/**
 * What the api and the views agree on. A tool returns its view's data as its
 * structuredContent (list_cards: CardsViewData, preview_step: StepPreviewData,
 * preview_cards: CardsPreviewData, study_cards: StudyData), and the view draws it.
 */
import type { StepCode, StepMode } from './step-frame/messages.js';

export type { StepCode, StepMode };

/** The ui:// resource that shows a deck's cards. The list_cards tool points at it. */
export const CARDS_VIEW_URI = 'ui://spaced-rep/cards';

/** The ui:// resource that shows one step in its frame. The preview_step tool points at it. */
export const STEP_PREVIEW_URI = 'ui://spaced-rep/step-preview';

/** The ui:// resource that plays cards before they are saved. The preview_cards tool points at it. */
export const CARDS_PREVIEW_URI = 'ui://spaced-rep/cards-preview';

/** The ui:// resource that plays a deck's due cards. The study_cards tool points at it. */
export const STUDY_VIEW_URI = 'ui://spaced-rep/study';

/** The MIME type an MCP Apps host expects for a view (ext-apps' RESOURCE_MIME_TYPE). */
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

/** One step of a card. front and back are null when the step is not a flashcard. */
export interface CardsViewStep {
  label: string;
  front: string | null;
  back: string | null;
}

export interface CardsViewCard {
  id: string;
  steps: CardsViewStep[];
}

/** How many cards list_cards returns when not told, and at most. */
export const CARDS_VIEW_DEFAULT_LIMIT = 50;
export const CARDS_VIEW_MAX_LIMIT = 200;

/**
 * One page of a deck's cards, newest first. nextCursor asks list_cards for the
 * page after this one and is null on the last page; total counts the whole deck.
 */
export interface CardsViewData {
  deck: { id: string; name: string };
  cards: CardsViewCard[];
  nextCursor: string | null;
  total: number;
}

/** The ways a step can be shown, as a list for checking input. */
export const STEP_MODES = ['review', 'context'] as const satisfies readonly StepMode[];

/**
 * One step to show: the code that draws it and what render is given. saved
 * names the version the code is from, and is null for code not saved yet.
 */
export interface StepPreviewData {
  code: StepCode;
  data: Record<string, unknown>;
  seed: number;
  mode: StepMode;
  saved: { versionId: string; version: number } | null;
}

/**
 * One step of a card to preview. source names the code that draws it: a key
 * of CardsPreviewData.sources.
 */
export interface CardsPreviewStep {
  label: string;
  source: string;
  data: Record<string, unknown>;
}

/**
 * One card to preview: its steps in order. Every step of a card is drawn
 * with the card's seed, as in a review.
 */
export interface CardsPreviewCard {
  seed: number;
  steps: CardsPreviewStep[];
}

/**
 * The code that draws steps: a saved step type version, or a draft, which is
 * step type code that is not saved yet. name is the step type's name, or the
 * name the draft was given.
 */
export interface CardsPreviewSource {
  name: string;
  code: StepCode;
  saved: { versionId: string; version: number } | null;
}

/**
 * Cards to play before they are saved. Each source's code is sent once,
 * however many steps it draws. deck is the deck the cards are meant for, when
 * the call named one.
 */
export interface CardsPreviewData {
  deck: { id: string; name: string } | null;
  cards: CardsPreviewCard[];
  sources: Record<string, CardsPreviewSource>;
}

/** How a step of a due card is shown: asked because it is due, or shown as a note because it is not. */
export const STUDY_SHOWS = ['ask', 'note'] as const;
export type StudyShow = (typeof STUDY_SHOWS)[number];

/** One step of a due card. source names the code that draws it: a key of StudyData.sources. */
export interface StudyStep {
  id: string;
  label: string;
  source: string;
  data: Record<string, unknown>;
  show: StudyShow;
}

/** One due card: its steps in order, all drawn with the card's seed. */
export interface StudyCard {
  id: string;
  seed: number;
  steps: StudyStep[];
}

/**
 * The due cards of a deck, to study. total counts every due card of the deck,
 * which may be more than are here. Each source's code is sent once, and every
 * source is a saved step type version.
 */
export interface StudyData {
  deck: { id: string; name: string };
  cards: StudyCard[];
  total: number;
  sources: Record<string, CardsPreviewSource>;
}

/** The four answers to "how well did you know it?", from forgotten to effortless. */
export const STUDY_RATINGS = ['AGAIN', 'HARD', 'GOOD', 'EASY'] as const;
export type StudyRating = (typeof STUDY_RATINGS)[number];
