/**
 * What the api and the views agree on. A tool returns its view's data as its
 * structuredContent (list_cards: CardsViewData, preview_step: StepPreviewData),
 * and the view draws it.
 */
import type { StepCode, StepMode } from './step-frame/messages.js';

export type { StepCode, StepMode };

/** The ui:// resource that shows a deck's cards. The list_cards tool points at it. */
export const CARDS_VIEW_URI = 'ui://spaced-rep/cards';

/** The ui:// resource that shows one step in its frame. The preview_step tool points at it. */
export const STEP_PREVIEW_URI = 'ui://spaced-rep/step-preview';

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
