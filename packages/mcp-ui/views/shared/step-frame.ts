import { buildStepDocument } from '../../src/step-frame/document';
import {
  type FinishMessage,
  type InitMessage,
  type StepCode,
  type StepMode,
  parseFrameMessage,
} from '../../src/step-frame/messages';

/** How long a frame gets to say anything before a view says it did not start. */
export const START_WAIT_MS = 5000;

/** What a view says when a frame stayed silent that long. */
export const NOT_STARTED = 'The step did not start. This app may not allow the frame it runs in.';

/** How much of an error the model is given. Enough for a browser's message, short for anything else. */
export const MAX_ERROR_FOR_MODEL = 200;

// The frame is as tall as its content says, within these.
const MIN_FRAME_HEIGHT = 60;
const MAX_FRAME_HEIGHT = 900;

/** One step to draw: the code that draws it and what its render is given. */
export interface StepToDraw {
  code: StepCode;
  data: Record<string, unknown>;
  seed: number;
  mode: StepMode;
  /** The frame's title, for someone who cannot see it. */
  title: string;
}

export interface StepHandlers {
  /** The frame sent something the view accepts: it is running. */
  onAlive(): void;
  onFinish(message: FinishMessage): void;
  onError(message: string): void;
}

/**
 * An error from a step's code, cut to what the model is given. The text is
 * that code's, so whoever passes it on quotes it and names it as data.
 */
export function shortError(message: string): string {
  return message.length > MAX_ERROR_FOR_MODEL ? `${message.slice(0, MAX_ERROR_FOR_MODEL)}…` : message;
}

/**
 * Puts the step in a frame inside box and talks to it. The frame may run
 * scripts and nothing more: without allow-same-origin the code in it has an
 * origin of its own, and cannot reach this view, the host, or the user's
 * session. Returns a function that stops listening to it.
 */
export function drawStep(box: HTMLElement, step: StepToDraw, handlers: StepHandlers): () => void {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.title = step.title;
  frame.style.height = `${MIN_FRAME_HEIGHT}px`;
  frame.srcdoc = buildStepDocument(step.code);

  const listening = new AbortController();

  window.addEventListener(
    'message',
    (event) => {
      // Only this frame may speak. The sandbox gives whatever runs in it the
      // origin "null", so a message with an origin is not from a step. It is
      // the view's own policy (frame-src 'none' in its index.html) that keeps
      // the step's code from sending the frame to another page.
      if (event.source !== frame.contentWindow || event.origin !== 'null') return;
      const message = parseFrameMessage(event.data);
      if (!message) return;
      handlers.onAlive();

      if (message.type === 'ready') {
        // Answered every time: a frame that reloads itself says ready again,
        // and would stay blank if only the first were answered.
        const init: InitMessage = {
          type: 'init',
          data: step.data,
          seed: step.seed,
          mode: step.mode,
        };
        // A frame with no origin of its own can only be addressed with "*".
        frame.contentWindow?.postMessage(init, '*');
      } else if (message.type === 'resize') {
        const height = Math.min(MAX_FRAME_HEIGHT, Math.max(MIN_FRAME_HEIGHT, message.height));
        frame.style.height = `${height}px`;
      } else if (message.type === 'finish') {
        handlers.onFinish(message);
      } else {
        handlers.onError(message.message);
      }
    },
    { signal: listening.signal },
  );

  box.replaceChildren(frame);
  return () => listening.abort();
}
