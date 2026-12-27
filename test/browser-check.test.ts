import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';

const code = readFileSync('public/browser-check.js', 'utf8');

/** The script in a window of its own, as a browser that supports these selectors */
function open(selectors: readonly string[], more: object = {}): Map<string, (event: unknown) => void> {
  document.body.innerHTML = '<div id="startup-screen"></div>';
  const heard = new Map<string, (event: unknown) => void>();
  const CSS = { supports: (text: string) => selectors.some((s) => text === `selector(${s})`) };
  const addEventListener = (type: string, listener: (event: unknown) => void): void => {
    heard.set(type, listener);
  };
  const window = { CSS, HTMLDialogElement: class {}, structuredClone: () => undefined, addEventListener, ...more };
  runInNewContext(code, { window, CSS, document });

  return heard;
}
const notice = (): HTMLElement | null => document.querySelector('#browser-notice');

afterEach(() => document.body.replaceChildren());

describe('the check before the game loads', () => {
  it('says nothing in a browser that has what the game needs', () => {
    open([':has(a)', '&']);
    expect(notice()).toBeNull();
  });

  it.each([
    ['no :has()', ['&'], {}],
    ['no nested style rules', [':has(a)'], {}],
    ['no dialogs', [':has(a)', '&'], { HTMLDialogElement: undefined }],
    ['no CSS.supports', [], { CSS: undefined }],
  ])('names the browsers that work: %s', (_, selectors, more) => {
    open(selectors, more);
    expect(notice()?.textContent).toMatch(/This browser cannot run SignalRange.*Chrome.*Firefox.*Safari/u);
    expect(document.activeElement?.textContent).toBe('Try anyway');
    notice()?.querySelector('button')?.click();
    expect(notice()).toBeNull();
  });

  it('is shown when the browser cannot read the code of the game, not for other errors', () => {
    const heard = open([':has(a)', '&']);
    heard.get('error')?.({ error: { name: 'TypeError' } });
    expect(notice()).toBeNull();
    heard.get('error')?.({ error: { name: 'SyntaxError' } });
    expect(notice()).not.toBeNull();
  });

  it('is written in old JavaScript', () => {
    expect(code).not.toMatch(/[=]>|`|\b(?:const|let|class)\b|\?\./u);
  });
});
