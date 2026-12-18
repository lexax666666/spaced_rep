// @vitest-environment happy-dom
import { readBuiltInStepType } from './built-in-step-types';

const flashcard = readBuiltInStepType('flash-card-general');

interface Drawn {
  root: HTMLElement;
  finish: ReturnType<typeof vi.fn>;
  front: HTMLElement;
  back: HTMLElement;
  flip: HTMLButtonElement;
  undo: HTMLButtonElement;
}

type Render = (args: {
  data: unknown;
  seed: number;
  mode: string;
  root: HTMLElement;
  step: { finish: () => void };
}) => void;

const find = <T extends HTMLElement>(
  root: HTMLElement,
  selector: string,
): T => {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`Nothing matches ${selector}`);
  return found;
};

/** Puts the flashcard's html in a root, as the step frame does before render runs. */
function mount(): { root: HTMLElement; render: Render } {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  root.innerHTML = flashcard.html;
  const render = new Function(`${flashcard.js}\nreturn render;`)() as Render;
  return { root, render };
}

/** Draws the flashcard the way the step frame does: css, html, then the js and its render. */
function draw(data: unknown, mode = 'review'): Drawn {
  const { root, render } = mount();
  const finish = vi.fn();

  render({ data, seed: 1, mode, root, step: { finish } });

  return {
    root,
    finish,
    front: find(root, '[data-face="front"]'),
    back: find(root, '[data-face="back"]'),
    flip: find(root, '[data-action="flip"]'),
    undo: find(root, '[data-action="undo"]'),
  };
}

const card = { front: 'What is the capital of France?', back: 'Paris' };
const card1 = card;

describe('The built-in flashcard', () => {
  describe('in a review', () => {
    it('should show the front and keep the back hidden', () => {
      const { front, back, flip, undo, finish } = draw(card);

      expect(front.hidden).toBe(false);
      expect(front.textContent).toContain(card.front);
      expect(back.hidden).toBe(true);
      expect(flip.hidden).toBe(false);
      expect(undo.hidden).toBe(true);
      expect(finish).not.toHaveBeenCalled();
    });

    it('should flip to the back when the card is tapped, and say the user has answered', () => {
      const { root, front, back, flip, undo, finish } = draw(card);

      find(root, '[data-text="front"]').click();

      expect(front.hidden).toBe(true);
      expect(back.hidden).toBe(false);
      expect(back.textContent).toContain(card.back);
      expect(flip.hidden).toBe(true);
      expect(undo.hidden).toBe(false);
      expect(finish).toHaveBeenCalledTimes(1);
      // A flashcard cannot tell right from wrong: it gives no score.
      expect(finish).toHaveBeenCalledWith();
    });

    it('should flip with the button, for a keyboard, and move the focus to Flip back', () => {
      const { back, flip, undo, finish } = draw(card);

      flip.focus();
      flip.click();

      expect(back.hidden).toBe(false);
      expect(document.activeElement).toBe(undo);
      expect(finish).toHaveBeenCalledTimes(1);
    });

    it('should flip back to the front with Flip back, and return the focus', () => {
      const { front, back, flip, undo } = draw(card);
      flip.click();

      undo.click();

      expect(front.hidden).toBe(false);
      expect(back.hidden).toBe(true);
      expect(flip.hidden).toBe(false);
      expect(undo.hidden).toBe(true);
      expect(document.activeElement).toBe(flip);
    });

    it('should say the user has answered once, however often the card is flipped', () => {
      const { flip, undo, finish } = draw(card);

      flip.click();
      undo.click();
      flip.click();
      undo.click();
      flip.click();

      expect(finish).toHaveBeenCalledTimes(1);
    });

    it('should stay on the back when the back is tapped', () => {
      const { root, back, finish } = draw(card);
      find(root, '[data-text="front"]').click();

      find(root, '[data-text="back"]').click();

      expect(back.hidden).toBe(false);
      expect(finish).toHaveBeenCalledTimes(1);
    });
  });

  describe('in context', () => {
    it('should show both sides, nothing to press, and never say the user answered', () => {
      const { root, front, back, flip, undo, finish } = draw(card, 'context');

      expect(front.hidden).toBe(false);
      expect(back.hidden).toBe(false);
      expect(flip.hidden).toBe(true);
      expect(undo.hidden).toBe(true);

      find(root, '[data-text="front"]').click();

      expect(back.hidden).toBe(false);
      expect(finish).not.toHaveBeenCalled();
    });

    it('should treat a mode it does not know as context', () => {
      const { back, flip, finish } = draw(card, 'a-mode-added-later');

      expect(back.hidden).toBe(false);
      expect(flip.hidden).toBe(true);
      expect(finish).not.toHaveBeenCalled();
    });
  });

  describe("the card's text", () => {
    it('should show markup as text, not as elements', () => {
      const { root } = draw({
        front: '<img src=x onerror=alert(1)>',
        back: '<b>bold</b>',
      });

      expect(find(root, '[data-text="front"]').textContent).toBe(
        '<img src=x onerror=alert(1)>',
      );
      expect(find(root, '[data-text="back"]').textContent).toBe('<b>bold</b>');
      expect(root.querySelector('img, b')).toBeNull();
    });

    it('should hide what is hidden by its own css, whatever the page around it does', () => {
      // .face sets display, which would show a hidden face without this rule.
      expect(flashcard.css).toMatch(/\[hidden\]\s*\{\s*display:\s*none/);
    });

    it('should keep line breaks', () => {
      const { root } = draw({ front: 'one\ntwo', back: 'three' });

      expect(find(root, '[data-text="front"]').textContent).toBe('one\ntwo');
      expect(flashcard.css).toMatch(/white-space:\s*pre-wrap/);
    });

    it('should show a number as its digits', () => {
      const { root } = draw({ front: '2 + 2', back: 4 });

      expect(find(root, '[data-text="back"]').textContent).toBe('4');
    });

    it('should show the card only once it is drawn, so one that fails shows no empty card', () => {
      const { root, render } = mount();
      const card = find(root, '.flashcard');
      expect(card.hidden).toBe(true);

      expect(() =>
        render({
          data: { front: 'no back' },
          seed: 1,
          mode: 'review',
          root,
          step: { finish: vi.fn() },
        }),
      ).toThrow(/back/);
      expect(card.hidden).toBe(true);

      render({
        data: card1,
        seed: 1,
        mode: 'review',
        root,
        step: { finish: vi.fn() },
      });
      expect(card.hidden).toBe(false);
    });

    it.each([
      ['no back', { front: 'only a front' }, /back/],
      ['no front', { back: 'only a back' }, /front/],
      [
        'a front that is not text',
        { front: { nested: true }, back: 'b' },
        /front/,
      ],
      ['no data at all', undefined, /front/],
    ])('should fail, naming the field, with %s', (_name, data, message) => {
      expect(() => draw(data)).toThrow(message);
    });
  });
});
