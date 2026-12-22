import { STEP_FRAME_CSP, buildStepDocument } from './document';
import type { StepCode } from './messages';
import { STEP_RUNTIME_JS } from './runtime';

const CODE: StepCode = {
  html: '<p id="word"></p>',
  css: 'p { color: red }',
  js: 'function render({ data, root }) { root.querySelector("#word").textContent = data.word; }',
};

/** The code as the runtime will read it back out of the document. */
function codeIn(page: string): unknown {
  const parsed = new DOMParser().parseFromString(page, 'text/html');
  return JSON.parse(parsed.getElementById('step-code')?.textContent ?? 'null');
}

const count = (page: string, part: string): number => page.toLowerCase().split(part).length - 1;

describe('buildStepDocument', () => {
  it('should carry the code as data that reads back exactly', () => {
    expect(codeIn(buildStepDocument(CODE))).toEqual(CODE);
  });

  it('should not put the code into the page as markup', () => {
    const page = buildStepDocument(CODE);

    expect(page).not.toContain('<p id="word">');
    expect(new DOMParser().parseFromString(page, 'text/html').getElementById('root')?.innerHTML).toBe('');
  });

  it.each([
    ['a closing script tag', 'const tag = "</script><script>alert(1)</script>";'],
    ['a closing tag in capitals', 'const tag = "</SCRIPT >";'],
    ['an HTML comment opener', 'const a = "<!-- <script>"; if (a<!--b) {}'],
    ['a regex with a tag', 'const tag = /<\\/script>/u;'],
    ['quotes, backslashes and line separators', 'const s = "\\"\\\\  \'`${1}`";'],
  ])('should keep js with %s whole and inside its element', (_name, js) => {
    const page = buildStepDocument({ ...CODE, js });

    expect(codeIn(page)).toEqual({ ...CODE, js });
    // Two script elements, whatever the code holds: the data and our runtime.
    expect(count(page, '</script')).toBe(2);
    expect(count(page, '<script')).toBe(2);
    expect(count(page, '<!--')).toBe(0);
  });

  it('should keep html and css that try to close their surroundings as data too', () => {
    const code = { html: '</div></body><textarea>', css: '</style><script>alert(1)</script>', js: CODE.js };
    const page = buildStepDocument(code);

    expect(codeIn(page)).toEqual(code);
    expect(count(page, '</script')).toBe(2);
    expect(count(page, '</style')).toBe(1);
    expect(count(page, '<textarea')).toBe(0);
  });

  it('should run our runtime after the code is in the page', () => {
    const page = buildStepDocument(CODE);

    expect(page).toContain(`<script>${STEP_RUNTIME_JS}</script>`);
    expect(page.indexOf('id="step-code"')).toBeLessThan(page.indexOf(STEP_RUNTIME_JS));
    expect(page.indexOf('id="root"')).toBeLessThan(page.indexOf(STEP_RUNTIME_JS));
  });

  it('should size boxes by their border, so content as tall as the frame does not make it grow', () => {
    expect(buildStepDocument(CODE)).toContain('*, *::before, *::after { box-sizing: border-box; }');
  });

  it('should set its own content security policy before any script', () => {
    const page = buildStepDocument(CODE);
    const policy = `<meta http-equiv="Content-Security-Policy" content="${STEP_FRAME_CSP}">`;

    expect(page).toContain(policy);
    expect(page.indexOf(policy)).toBeLessThan(page.indexOf('<script'));
  });

  it('should allow inline code and embedded images, and nothing from the network', () => {
    const rules = Object.fromEntries(
      STEP_FRAME_CSP.split('; ').map((rule) => {
        const [name, ...sources] = rule.split(' ');
        return [name, sources];
      }),
    );

    expect(rules).toEqual({
      'default-src': ["'none'"],
      'script-src': ["'unsafe-inline'"],
      'style-src': ["'unsafe-inline'"],
      'img-src': ['data:', 'blob:'],
      'media-src': ['data:', 'blob:'],
      'font-src': ['data:'],
      'form-action': ["'none'"],
      'base-uri': ["'none'"],
    });
    expect(STEP_FRAME_CSP).not.toMatch(/https?:|\*|unsafe-eval/);
  });
});
