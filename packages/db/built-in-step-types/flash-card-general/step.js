/**
 * The built-in flashcard. In a review it shows the front; a tap on the card,
 * or the button, flips it to the back, and Flip back returns to the front.
 * In any other mode it shows both sides and asks nothing.
 *
 * This file is stored as the step type's js and runs in the step frame as a
 * plain script, so it uses nothing outside itself.
 */
function render({ data, root, step, mode }) {
  const textOf = (name) => {
    const value = data ? data[name] : undefined;
    if (typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value))
      return String(value);
    throw new Error('A flashcard needs "' + name + '" as text');
  };
  const sides = { front: textOf('front'), back: textOf('back') };

  const card = root.querySelector('.flashcard');
  const faces = {
    front: root.querySelector('[data-face="front"]'),
    back: root.querySelector('[data-face="back"]'),
  };
  const flip = root.querySelector('[data-action="flip"]');
  const undo = root.querySelector('[data-action="undo"]');

  // As text, never as markup: a card's text is whatever its author typed.
  root.querySelector('[data-text="front"]').textContent = sides.front;
  root.querySelector('[data-text="back"]').textContent = sides.back;

  // The html keeps the card hidden until here, so a card whose data is wrong
  // shows its error and no empty card.
  card.hidden = false;

  if (mode !== 'review') {
    // Context, and any mode added after this version was saved.
    card.dataset.side = 'both';
    faces.back.hidden = false;
    flip.hidden = true;
    undo.hidden = true;
    return;
  }

  const show = (side) => {
    const isBack = side === 'back';
    card.dataset.side = side;
    faces.front.hidden = isBack;
    faces.back.hidden = !isBack;
    flip.hidden = isBack;
    undo.hidden = !isBack;
  };

  // One answer per step: the first flip is the answer, a later one is a look.
  let hasAnswered = false;
  const showBack = () => {
    show('back');
    if (hasAnswered) return;
    hasAnswered = true;
    step.finish();
  };

  faces.front.addEventListener('click', showBack);
  flip.addEventListener('click', () => {
    showBack();
    undo.focus();
  });
  undo.addEventListener('click', () => {
    show('front');
    flip.focus();
  });

  show('front');
}
