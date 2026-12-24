/** @file dom - Small helpers to build the editor's panel */

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);

  return node;
};

export const button = (text: string, onclick: () => void, more: Partial<HTMLButtonElement> = {}): HTMLButtonElement =>
  el('button', { type: 'button', textContent: text, onclick, ...more });

export const section = (title: string, ...children: (Node | string)[]): HTMLElement => el('section', { ariaLabel: title }, el('h2', { textContent: title }), ...children);

/** A number with its name above it. `commit` runs once the number is entered. */
export function numberField(label: string, value: number, step: number, commit: (n: number) => void): HTMLLabelElement {
  const input = el('input', { type: 'number', value: String(value), step: String(step), name: label });
  input.onchange = () => commit(input.valueAsNumber);

  return el('label', {}, label, input);
}
