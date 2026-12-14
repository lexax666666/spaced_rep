import type { StepCode } from './messages.js';
import { STEP_RUNTIME_JS } from './runtime.js';

/**
 * The frame's own content security policy, so a step's code can fetch and
 * load nothing from the network whichever app shows it. Inline script and
 * style are what a step type is; images, sound and fonts may come embedded
 * in the step's data. A frame from srcdoc also inherits the policy of the
 * page around it, and a browser applies both.
 *
 * It is not a seal. Chrome 159 still lets code in the frame open a WebRTC
 * connection and add a preconnect hint, and each can carry a little data out
 * in the address it names; no policy a page can set stops either (the
 * `webrtc 'block'` directive was tried and changed nothing). So the frame is
 * given the step's data and nothing else.
 */
export const STEP_FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  // These two do not fall back to default-src.
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

// What every step starts from. Kept small: a step type's css is written
// against it, and saved versions never change. The system colours follow the
// light or dark setting of the page around the frame.
const BASE_CSS = [
  ':root { color-scheme: light dark; }',
  // With border-box, content as tall as the frame (min-height: 100vh) plus
  // its padding is no taller than the frame, so the frame does not keep growing.
  '*, *::before, *::after { box-sizing: border-box; }',
  'html, body { margin: 0; }',
  "body { font: 16px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif; }",
  '#root { padding: 16px; }',
  '[hidden] { display: none !important; }',
].join('\n');

/** JSON for inside a script element: with no "<" left, nothing in it can end the element. */
function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * The document a step's frame runs. The type's code travels in it as data;
 * our runtime, the only script in the markup, adds it to the page and calls
 * render. Put it in an iframe with sandbox="allow-scripts" and nothing more.
 */
export function buildStepDocument(code: StepCode): string {
  const { html, css, js } = code;
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${STEP_FRAME_CSP}">`,
    `<style>${BASE_CSS}</style>`,
    '</head>',
    '<body>',
    '<div id="root"></div>',
    `<script type="application/json" id="step-code">${jsonForScript({ html, css, js })}</script>`,
    `<script>${STEP_RUNTIME_JS}</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}
