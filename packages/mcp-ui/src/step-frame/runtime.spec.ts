// @vitest-environment node
// Each test makes a window of its own, so the page-wide one is not needed;
// and Vite, which the second run of the suite builds with, wants plain Node.
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { build } from 'vite';
import type { StepCode } from './messages';
import { STEP_RUNTIME_JS } from './runtime';

/**
 * The runtime's text as a view's build ships it: bundled and minified by
 * Vite. The frame runs this, not the source, so the suite runs against both.
 * A build that turned some syntax into a call to a helper outside the
 * function would pass on the source and fail here.
 */
async function builtRuntimeText(): Promise<string> {
  const entry = 'virtual:step-runtime-text';
  const runtime = fileURLToPath(new URL('./runtime.ts', import.meta.url));
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'step-runtime-text',
        resolveId: (id) => (id === entry ? `\0${entry}` : null),
        load: (id) =>
          id === `\0${entry}`
            ? `import { STEP_RUNTIME_JS } from ${JSON.stringify(runtime)}; globalThis.__builtStepRuntime = STEP_RUNTIME_JS;`
            : null,
      },
    ],
    build: { write: false, rollupOptions: { input: entry } },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((built) =>
    'output' in built ? built.output : [],
  );
  const chunk = outputs.find((output) => output.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('the build gave no script');
  const scope: { __builtStepRuntime?: string } = {};
  new Function('globalThis', chunk.code)(scope);
  if (!scope.__builtStepRuntime) throw new Error('the built script set no runtime text');
  return scope.__builtStepRuntime;
}

const texts = { 'as written': STEP_RUNTIME_JS, 'as built': '' };

beforeAll(async () => {
  texts['as built'] = await builtRuntimeText();
});

const CODE: StepCode = {
  html: '<p id="word">hola</p>',
  css: 'p { color: red }',
  js: 'function render() {}',
};

/** Stands for js that defined no render at all. */
const NOT_DEFINED = Symbol('not defined');

interface Frame {
  window: Window;
  /** Every message the runtime posted to the app, in order. */
  sent: Record<string, unknown>[];
  /** What the type's js defined as render; the runtime looks it up by name. */
  setRender(render: unknown): void;
  /** A message arriving in the frame, from the app unless another source is given. */
  receive(data: unknown, source?: unknown): void;
  /** Reports a new content height, as the browser's ResizeObserver would. */
  resizeTo(height: number): void;
}

/**
 * Runs the runtime's text, the way the frame's document does, in a window of
 * its own. Every name the text may use from outside itself is handed in here,
 * so a text that leans on anything else from its module fails.
 */
function startFrame(text: string, code: StepCode = CODE, render: unknown = () => undefined): Frame {
  const window = new Window();
  const { document } = window;
  document.body.innerHTML = '<div id="root"></div><script type="application/json" id="step-code"></script>';
  document.getElementById('step-code')!.textContent = JSON.stringify(code);

  const sent: Record<string, unknown>[] = [];
  const parent = { postMessage: (message: Record<string, unknown>) => sent.push(message) };
  let currentRender = render;
  let onResize: () => void = () => undefined;
  let height = 0;
  document.documentElement.getBoundingClientRect = () => ({ height }) as never;

  class ResizeObserver {
    constructor(callback: () => void) {
      onResize = callback;
    }
    observe(): void {}
  }
  const scope = {
    window,
    document,
    parent,
    ResizeObserver,
    get render() {
      if (currentRender instanceof Error) throw currentRender;
      return currentRender === NOT_DEFINED ? undefined : currentRender;
    },
  };
  new Function('scope', `with (scope) { ${text} }`)(scope);

  return {
    window,
    sent,
    setRender: (next) => {
      currentRender = next;
    },
    receive: (data, source = parent) => {
      window.dispatchEvent(new window.MessageEvent('message', { data, source: source as never }));
    },
    resizeTo: (next) => {
      height = next;
      onResize();
    },
  };
}

const INIT = { type: 'init', data: { word: 'hola' }, seed: 7, mode: 'review' };

/** A render that answers at once, as js calling step.finish(result) would. */
const finishingWith =
  (result?: unknown) =>
  ({ step }: { step: { finish: (result?: unknown) => void } }): void =>
    step.finish(result);

describe.each(['as written', 'as built'] as const)('the step frame runtime, %s', (variant) => {
  const start = (code?: StepCode, render?: unknown): Frame => startFrame(texts[variant], code, render);

  it('should add the css, put the html in root, run the js, then say ready', () => {
    const { window, sent } = start();
    const { document } = window;

    expect(document.querySelector('head style')?.textContent).toBe(CODE.css);
    expect(document.getElementById('root')?.innerHTML).toBe(CODE.html);
    const scripts = [...document.querySelectorAll('script:not([type])')];
    expect(scripts.map((script) => script.textContent)).toEqual([CODE.js]);
    expect(sent).toEqual([{ type: 'ready' }]);
  });

  it('should call render with the data, seed, mode, root and step when init arrives', () => {
    const render = vi.fn();
    const frame = start(CODE, render);

    frame.receive(INIT);

    expect(render).toHaveBeenCalledTimes(1);
    const [args] = render.mock.calls[0] as [Record<string, unknown>];
    expect(args.data).toEqual({ word: 'hola' });
    expect(args.seed).toBe(7);
    expect(args.mode).toBe('review');
    expect(args.root).toBe(frame.window.document.getElementById('root'));
    expect(typeof (args.step as { finish: unknown }).finish).toBe('function');
  });

  it('should ignore init from anything but the app, and a second init', () => {
    const render = vi.fn();
    const frame = start(CODE, render);

    frame.receive(INIT, { postMessage: () => undefined });
    expect(render).not.toHaveBeenCalled();

    frame.receive(INIT);
    frame.receive(INIT);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('should ignore a message that is not init', () => {
    const render = vi.fn();
    const frame = start(CODE, render);

    for (const data of [undefined, null, 'init', { type: 'reply' }]) frame.receive(data);

    expect(render).not.toHaveBeenCalled();
  });

  it('should post finish with the score when the code calls step.finish', () => {
    const frame = start(CODE, finishingWith({ score: 0.8 }));

    frame.receive(INIT);

    expect(frame.sent).toEqual([{ type: 'ready' }, { type: 'finish', score: 0.8 }]);
  });

  it.each([[undefined], [{}], [{ score: undefined }], [{ score: null }]])(
    'should post finish with no score for step.finish(%j)',
    (result) => {
      const frame = start(CODE, finishingWith(result));

      frame.receive(INIT);

      expect(frame.sent.at(-1)).toEqual({ type: 'finish', score: null });
    },
  );

  it.each([1.5, -1, Number.NaN, '1'])('should refuse the score %j as an error, and post no finish', (score) => {
    const frame = start(CODE, finishingWith({ score }));

    frame.receive(INIT);

    expect(frame.sent).toEqual([
      { type: 'ready' },
      { type: 'error', message: `step.finish: score must be a number from 0 to 1, not ${String(score)}` },
    ]);
  });

  it('should post error with the message when render throws', () => {
    const frame = start(CODE, () => {
      throw new TypeError('data.word is undefined');
    });

    frame.receive(INIT);

    expect(frame.sent.at(-1)).toEqual({ type: 'error', message: 'data.word is undefined' });
  });

  it('should post error when the js defines no render', () => {
    const frame = start(CODE, NOT_DEFINED);

    frame.receive(INIT);

    expect(frame.sent.at(-1)).toEqual({
      type: 'error',
      message: 'The js does not define render({ data, seed, root, step, mode })',
    });
  });

  it('should treat a render that cannot be read yet as not defined', () => {
    // `const render` in a script that threw before reaching it: reading the name throws.
    const frame = start(CODE, new ReferenceError("Cannot access 'render' before initialization"));

    frame.receive(INIT);

    expect(frame.sent.at(-1)).toEqual({
      type: 'error',
      message: 'The js does not define render({ data, seed, root, step, mode })',
    });
  });

  it('should post an error the page reports, such as a syntax error in the js', () => {
    const frame = start();

    frame.window.dispatchEvent(
      new frame.window.ErrorEvent('error', { message: "Uncaught SyntaxError: Unexpected token '}'" }),
    );

    expect(frame.sent.at(-1)).toEqual({ type: 'error', message: "Uncaught SyntaxError: Unexpected token '}'" });
  });

  it('should not add "no render" after an error was already posted', () => {
    const frame = start(CODE, NOT_DEFINED);
    frame.window.dispatchEvent(new frame.window.ErrorEvent('error', { message: 'Uncaught SyntaxError: bad' }));

    frame.receive(INIT);

    expect(frame.sent).toEqual([{ type: 'ready' }, { type: 'error', message: 'Uncaught SyntaxError: bad' }]);
  });

  it('should post a promise rejection nobody handled', () => {
    const frame = start();
    const event = new frame.window.Event('unhandledrejection');
    Object.assign(event, { reason: new Error('fetch is blocked') });

    frame.window.dispatchEvent(event);

    expect(frame.sent.at(-1)).toEqual({ type: 'error', message: 'fetch is blocked' });
  });

  it('should say so when a rejection carries no reason', () => {
    const frame = start();

    frame.window.dispatchEvent(new frame.window.Event('unhandledrejection'));

    expect(frame.sent.at(-1)).toEqual({ type: 'error', message: 'The code failed without saying why' });
  });

  it("should not report the browser's notice about a ResizeObserver loop, which is not a failure", () => {
    const frame = start(CODE, NOT_DEFINED);

    frame.window.dispatchEvent(
      new frame.window.ErrorEvent('error', {
        message: 'ResizeObserver loop completed with undelivered notifications.',
      }),
    );
    expect(frame.sent).toEqual([{ type: 'ready' }]);

    // Nor does it count as the js having failed already.
    frame.receive(INIT);
    expect(frame.sent.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('does not define render') as string });
  });

  it('should post resize when the content height changes, rounded up, and not when it stays', () => {
    const frame = start();

    frame.resizeTo(123.2);
    frame.resizeTo(123.2);
    frame.resizeTo(80);

    expect(frame.sent).toEqual([
      { type: 'ready' },
      { type: 'resize', height: 124 },
      { type: 'resize', height: 80 },
    ]);
  });

  it('should not hold a closing script tag, which would end its script element early', () => {
    expect(texts[variant]).not.toMatch(/<\/script|<!--/i);
  });
});
