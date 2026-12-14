/**
 * The messages between a step's frame and the app around it. The frame runs
 * a step type's code, which is not ours, so the two sides exchange plain data
 * only, and the app reads what the frame sends with parseFrameMessage.
 *
 *   frame -> app  ready    our runtime has loaded and the type's code has run
 *   app -> frame  init     this step's data, seed and mode; the runtime then
 *                          calls render({ data, seed, root, step, mode })
 *   frame -> app  finish   the code called step.finish({ score })
 *   frame -> app  resize   the content's height changed
 *   frame -> app  error    the code threw
 */

/** How a step is shown: 'review' asks, 'context' shows it with its answer. */
export type StepMode = 'review' | 'context';

/** The code of one step type version. */
export interface StepCode {
  html: string;
  css: string;
  js: string;
}

export interface InitMessage {
  type: 'init';
  data: Record<string, unknown>;
  /** The number render gets, so anything it randomises can be shown again the same way. */
  seed: number;
  mode: StepMode;
}

export interface ReadyMessage {
  type: 'ready';
}

export interface FinishMessage {
  type: 'finish';
  /** From 0, all wrong, to 1, all right; null when the code gave none. */
  score: number | null;
}

export interface ResizeMessage {
  type: 'resize';
  height: number;
}

export interface ErrorMessage {
  type: 'error';
  message: string;
}

export type FrameToApp = ReadyMessage | FinishMessage | ResizeMessage | ErrorMessage;

/** An error message is shown to the user and to the model, so it is kept short. */
export const MAX_ERROR_MESSAGE_LENGTH = 500;

// Control characters, and invisible ones such as the marks that reverse text.
const CONTROL_OR_INVISIBLE = /[\p{Cc}\p{Cf}]+/gu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What stands in for an error that came with no text. */
export const NO_ERROR_TEXT = 'The code failed without saying why';

function tidyErrorText(text: string): string {
  // Cut first: the text is the frame's, and it may be of any length.
  const oneLine = text
    .slice(0, MAX_ERROR_MESSAGE_LENGTH * 4)
    .replace(CONTROL_OR_INVISIBLE, ' ')
    .trim();
  if (oneLine === '') return NO_ERROR_TEXT;
  return oneLine.length > MAX_ERROR_MESSAGE_LENGTH
    ? `${oneLine.slice(0, MAX_ERROR_MESSAGE_LENGTH)}…`
    : oneLine;
}

/**
 * What the frame sent, if it is one of the four messages a frame may send
 * and its values are in range. Anything else gives null and is dropped: the
 * code in the frame can post whatever it likes. Returns a new object holding
 * only the fields the message has.
 */
export function parseFrameMessage(value: unknown): FrameToApp | null {
  if (!isRecord(value)) return null;

  switch (value.type) {
    case 'ready':
      return { type: 'ready' };
    case 'finish': {
      const score = value.score ?? null;
      if (score === null) return { type: 'finish', score: null };
      return typeof score === 'number' && score >= 0 && score <= 1 ? { type: 'finish', score } : null;
    }
    case 'resize': {
      const { height } = value;
      return typeof height === 'number' && Number.isFinite(height) && height >= 0
        ? { type: 'resize', height }
        : null;
    }
    case 'error':
      return typeof value.message === 'string'
        ? { type: 'error', message: tidyErrorText(value.message) }
        : null;
    default:
      return null;
  }
}
