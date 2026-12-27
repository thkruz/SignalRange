import { expect, type Locator, type Page } from '@playwright/test';
import { simAdvance } from './test-clock';

interface PointerCount {
  __pointerEvents?: number;
}

/**
 * A player with only a keyboard. Things are reached with Tab, never with a script focus or a click;
 * `expectNoPointer` proves it at the end.
 */
export class Keys {
  constructor(readonly page: Page) {}

  /** Before the page opens: count every press that did not come from the keyboard */
  async watchPointer(): Promise<void> {
    await this.page.addInitScript(() => {
      const w = window as unknown as PointerCount;
      w.__pointerEvents = 0;
      for (const type of ['pointerdown', 'mousedown', 'wheel', 'touchstart']) window.addEventListener(type, () => (w.__pointerEvents = (w.__pointerEvents ?? 0) + 1), true);
    });
  }

  async expectNoPointer(): Promise<void> {
    expect(await this.page.evaluate(() => (window as unknown as PointerCount).__pointerEvents)).toBe(0);
  }

  /** What has the keyboard now, for messages */
  focus(): Promise<string> {
    return this.page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return '(page)';
      const name = el.getAttribute('aria-label') ?? (el as HTMLElement).innerText ?? '';

      return `${el.tagName.toLowerCase()}#${el.id || el.getAttribute('data-testid') || ''} "${name.trim().replace(/\s+/gu, ' ').slice(0, 50)}"`;
    });
  }

  async has(target: Locator): Promise<boolean> {
    return target.evaluateAll((els) => els.includes(document.activeElement as HTMLElement));
  }

  /** Tab until `target` has the focus */
  async to(target: Locator, what: string, limit = 90): Promise<void> {
    const stops: string[] = [];
    for (let i = 0; i <= limit; i++) {
      if (await this.has(target)) {
        await expect(target.and(this.page.locator(':focus')).first(), `${what} shows the focus`).toBeVisible();

        return;
      }
      stops.push(await this.focus());
      await this.page.keyboard.press('Tab');
    }
    throw new Error(`Tab does not reach ${what}. Stops: ${[...new Set(stops)].join(' > ')}`);
  }

  async press(target: Locator, what: string, key: 'Enter' | 'Space' = 'Enter'): Promise<void> {
    await this.to(target, what);
    await this.page.keyboard.press(key);
  }

  async type(target: Locator, text: string, what: string): Promise<void> {
    await this.to(target, what);
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.type(text);
  }

  /** A drop-down list: arrow keys until this option is chosen */
  async pick(target: Locator, option: string | RegExp, what: string): Promise<void> {
    await this.to(target, what);
    await this.page.keyboard.press('Home');
    const now = (): Promise<string> => target.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? '');
    const isIt = (text: string): boolean => (typeof option === 'string' ? text === option : option.test(text));
    for (let i = 0; i < 60; i++) {
      if (isIt(await now())) return;
      await this.page.keyboard.press('ArrowDown');
    }
    throw new Error(`${what} does not offer ${option}; it stands on "${await now()}"`);
  }

  /** Round buttons, menus and sliders: this arrow key until `target` has the focus */
  async arrowTo(target: Locator, what: string, key: 'ArrowDown' | 'ArrowRight' = 'ArrowDown', limit = 30): Promise<void> {
    for (let i = 0; i <= limit; i++) {
      if (await this.has(target)) return;
      await this.page.keyboard.press(key);
    }
    throw new Error(`${key} does not reach ${what}; the focus is on ${await this.focus()}`);
  }

  /** Somebody speaks: Space goes on, until nobody does */
  async listen(): Promise<void> {
    const overlay = this.page.locator('.dialog-overlay');
    for (let i = 0; i < 40 && (await overlay.count()) > 0; i++) {
      await simAdvance(this.page, 700);
      if ((await overlay.count()) > 0) await this.page.keyboard.press('Space');
      await simAdvance(this.page, 500);
    }
    await expect(overlay, 'nobody speaks').toHaveCount(0);
  }
}
