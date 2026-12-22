import type { FrameToApp, StepCode, StepMode } from './messages.js';

/** What a step type's code may call on the app. Each method only posts a message. */
export interface StepApi {
  /** "The user has answered." score is optional: 0 is all wrong, 1 is all right. */
  finish(result?: { score?: number | null }): void;
}

/** What render is called with. */
export interface RenderArgs {
  data: Record<string, unknown>;
  seed: number;
  mode: StepMode;
  /** The element the step draws into. The type's html is already inside it. */
  root: HTMLElement;
  step: StepApi;
}

// What the step type's js defines. The runtime looks it up by name once that
// js has run, so it is read with typeof and never assumed to be there.
declare const render: ((args: RenderArgs) => unknown) | undefined;

/**
 * Our code inside the frame, the same for every step type. It adds the type's
 * css, html and js to the page, creates the step object, and calls the
 * author's render when the app sends init.
 *
 * The frame gets this function's text, not the module, so it must use nothing
 * outside itself: no imports, no helpers, and no syntax a build would rewrite
 * into a call to one.
 */
export function stepRuntime(): void {
  const send = (message: FrameToApp): void => parent.postMessage(message, '*');

  let failed = false;
  const fail = (reason: unknown): void => {
    failed = true;
    const text =
      typeof reason === 'object' && reason !== null && 'message' in reason ? reason.message : reason;
    send({ type: 'error', message: String(text || 'The code failed without saying why') });
  };

  // On before the type's js runs, so a syntax error in it is reported too.
  window.addEventListener('error', (event) => {
    // A browser's notice that a ResizeObserver could not finish in one go.
    // It arrives as an error, and nothing has failed.
    if (String(event.message).indexOf('ResizeObserver loop') === 0) return;
    fail(event.message);
  });
  window.addEventListener('unhandledrejection', (event) => fail(event.reason));

  const step: StepApi = Object.freeze({
    finish(result?: { score?: number | null }): void {
      const score = result ? result.score : undefined;
      if (score === undefined || score === null) {
        send({ type: 'finish', score: null });
        return;
      }
      if (typeof score !== 'number' || !(score >= 0 && score <= 1)) {
        throw new RangeError('step.finish: score must be a number from 0 to 1, not ' + String(score));
      }
      send({ type: 'finish', score });
    },
  });

  // The code travels in the document as data and is added here with the DOM,
  // so nothing in it can break the markup around it. The html goes in with
  // innerHTML: a script element inside it does not run.
  const code = JSON.parse(document.getElementById('step-code')?.textContent || '{}') as Partial<StepCode>;
  const root = document.getElementById('root') as HTMLElement;
  const style = document.createElement('style');
  style.textContent = code.css || '';
  document.head.appendChild(style);
  root.innerHTML = code.html || '';
  const script = document.createElement('script');
  script.textContent = code.js || '';
  document.body.appendChild(script);

  const findRender = (): ((args: RenderArgs) => unknown) | null => {
    try {
      return typeof render === 'function' ? render : null;
    } catch {
      // `const render` in js that threw before reaching it.
      return null;
    }
  };

  let started = false;
  window.addEventListener('message', (event) => {
    const message = event.data as { type?: unknown; data?: unknown; seed?: unknown; mode?: unknown } | null;
    if (event.source !== parent || started || !message || message.type !== 'init') return;
    started = true;

    const authorRender = findRender();
    if (!authorRender) {
      // Stay quiet when the js already failed: that error says why.
      if (!failed) fail('The js does not define render({ data, seed, root, step, mode })');
      return;
    }
    try {
      authorRender({
        data: message.data as Record<string, unknown>,
        seed: message.seed as number,
        mode: message.mode as StepMode,
        root,
        step,
      });
    } catch (error) {
      fail(error);
    }
  });

  if (typeof ResizeObserver === 'function') {
    let lastHeight = -1;
    new ResizeObserver(() => {
      const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
      if (height === lastHeight) return;
      lastHeight = height;
      send({ type: 'resize', height });
    }).observe(document.documentElement);
  }

  send({ type: 'ready' });
}

/** The runtime as the text of a script that runs it. */
export const STEP_RUNTIME_JS = `(${stepRuntime.toString()})();`;
