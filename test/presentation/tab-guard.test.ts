import { guardTab, holdTab } from '@app/presentation/tab-guard';
import { tabStops } from '@app/presentation/tab-stops';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ids = (els: HTMLElement[]): string[] => els.map((el) => el.id);
const press = (): boolean => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));

beforeEach(() => {
  // jsdom has no layout: what the page hides, it hides with this class
  Object.defineProperty(HTMLElement.prototype, 'checkVisibility', {
    configurable: true,
    value(this: HTMLElement, options?: CheckVisibilityOptions) {
      return !this.closest(options?.opacityProperty ? '.gone, .transparent' : '.gone');
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'checkVisibility');
  document.body.innerHTML = '';
});

describe('tabStops', () => {
  it('leaves out what is invisible, disabled or taken out of the order', () => {
    document.body.innerHTML =
      '<button id="a"></button><button id="b" disabled></button><button id="c" tabindex="-1"></button><i id="d" tabindex="0"></i><p class="gone"><button id="e"></button></p>';
    expect(ids(tabStops(document.body))).toEqual(['a', 'd']);
  });

  it('keeps a transparent round button that its label draws', () => {
    document.body.innerHTML =
      '<label><input type="radio" id="a" class="transparent">1</label><label class="transparent"><input type="checkbox" id="b">2</label><button id="c" class="transparent"></button>';
    expect(ids(tabStops(document.body))).toEqual(['a']);
  });

  it('stops once at a group of round buttons', () => {
    document.body.innerHTML =
      '<input type="radio" name="n" id="a"><input type="radio" name="n" id="b" checked><input type="radio" name="m" id="c"><input type="radio" name="m" id="d">';
    expect(ids(tabStops(document.body))).toEqual(['b', 'c']);
  });
});

describe('guardTab', () => {
  const setUp = (isOn: boolean): { listeners: AbortController; ends: HTMLElement[] } => {
    const listeners = new AbortController();
    document.body.innerHTML = '<button id="a"></button><button id="b"></button>';
    guardTab(() => isOn, listeners.signal);
    press();

    return { listeners, ends: [...document.querySelectorAll<HTMLElement>('.tab-guard')] };
  };

  it('goes from the last thing to the first and back', () => {
    const { listeners, ends } = setUp(true);
    document.getElementById('b')?.focus();
    ends[1].focus();
    expect(document.activeElement?.id).toBe('a');
    ends[0].focus();
    expect(document.activeElement?.id).toBe('b');
    listeners.abort();
  });

  it('starts at the first thing when nothing had the focus', () => {
    const { listeners, ends } = setUp(true);
    ends[0].focus();
    expect(document.activeElement?.id).toBe('a');
    listeners.abort();
  });

  it('stays at the end when things are added to the page', () => {
    const { listeners, ends } = setUp(true);
    document.body.append(document.createElement('button'));
    press();
    expect(document.body.lastElementChild).toBe(ends[1]);
    listeners.abort();
  });

  it('is no stop outside a mission', () => {
    const { listeners, ends } = setUp(false);
    expect(ends.map((el) => el.tabIndex)).toEqual([-1, -1]);
    listeners.abort();
  });
});

describe('holdTab', () => {
  it('takes the focus and goes round inside the window', () => {
    document.body.innerHTML = '<button id="behind"></button><div id="results"><button id="a"></button><button id="b"></button></div>';
    const results = document.getElementById('results')!;
    holdTab(results);
    holdTab(results);
    expect(document.activeElement).toBe(results);
    const tab = (shiftKey = false): string => {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));

      return document.activeElement?.id ?? '';
    };
    expect([tab(), tab(), tab(), tab(true)]).toEqual(['a', 'b', 'a', 'b']);
  });
});
