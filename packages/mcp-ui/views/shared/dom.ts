/** What the views share for building their pages. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Makes an element. Text always goes in as text, never as markup. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

/** The first text a tool result carries (for an error: what the model was told), or null. */
export function resultText(result: { content?: unknown }): string | null {
  const [first] = Array.isArray(result.content) ? result.content : [];
  return isRecord(first) && first.type === 'text' && typeof first.text === 'string' && first.text
    ? first.text
    : null;
}

/** Replaces the view with one line of text: loading, or something went wrong. */
export function renderMessage(root: HTMLElement, text: string): void {
  root.replaceChildren(el('p', 'message', text));
}
