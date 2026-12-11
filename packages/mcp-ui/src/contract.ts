/**
 * What the api and the views agree on. The api's tool returns CardsViewData as
 * its structuredContent; the view draws it.
 */

/** The ui:// resource that shows a deck's cards. The list_cards tool points at it. */
export const CARDS_VIEW_URI = 'ui://spaced-rep/cards';

/** The ui:// resource of the inner frame trial. Throwaway: not for merging. */
export const SPIKE_VIEW_URI = 'ui://spaced-rep/spike';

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
