import { el, renderMessage, resultText } from './dom';

describe('el', () => {
  it('should put text in as text, never as markup', () => {
    const node = el('p', 'note', '<b>bold</b>');

    expect(node.className).toBe('note');
    expect(node.querySelector('b')).toBeNull();
    expect(node.textContent).toBe('<b>bold</b>');
  });
});

describe('resultText', () => {
  it("should give the result's first text block", () => {
    expect(resultText({ content: [{ type: 'text', text: 'Deck not found' }] })).toBe('Deck not found');
  });

  it('should give null when there is no text to show', () => {
    expect(resultText({})).toBeNull();
    expect(resultText({ content: [{ type: 'image' }] })).toBeNull();
    expect(resultText({ content: [{ type: 'text', text: '' }] })).toBeNull();
  });
});

describe('renderMessage', () => {
  it('should replace the view with one message', () => {
    const root = document.createElement('main');
    root.append(el('h1', '', 'Spanish'), el('p', '', 'two cards'));

    renderMessage(root, 'These cards could not be shown.');

    expect(root.children).toHaveLength(1);
    expect(root.querySelector('p.message')?.textContent).toBe('These cards could not be shown.');
  });
});
