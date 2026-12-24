import { FieldView } from '@app/campaigns/frontline/site3d/field-view';
import { afterEach, describe, expect, it, vi } from 'vitest';

const press = (key: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);

  return event;
};

describe('FieldView, keys that the page must not get', () => {
  let view: FieldView | null = null;

  afterEach(() => {
    view?.dispose();
    view = null;
    document.body.innerHTML = '';
  });

  const open = (): HTMLElement => {
    document.body.innerHTML = '<div id="panel"><div id="stage"></div></div>';
    const stage = document.querySelector<HTMLElement>('#stage')!;
    const scene = { useSteer: vi.fn(), softenOutline: vi.fn(), aim: () => null, highlight: vi.fn(), look: vi.fn(), isBusy: () => false, lit: [] };
    view = new FieldView({
      panel: document.querySelector<HTMLElement>('#panel')!,
      stage,
      scene: scene as never,
      isShown: () => true,
      keys: () => new Map(),
      papers: () => [],
      needed: () => null,
      callOut: () => undefined,
    });

    return stage;
  };

  // The page would lose the focus to the browser, and that pauses the mission
  it('Tab while somebody speaks does not leave the page', () => {
    open();
    document.body.insertAdjacentHTML('beforeend', '<div class="dialog-overlay dialog-overlay--field"></div>');
    expect(press('Tab').defaultPrevented).toBe(true);
  });

  it('the Escape that frees the mouse does not open the pause menu, the next one does', () => {
    const stage = open();
    let locked: Element | null = stage;
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => locked });
    document.exitPointerLock = () => {
      locked = null;
      document.dispatchEvent(new Event('pointerlockchange'));
    };
    const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    try {
      expect(press('Escape').defaultPrevented).toBe(true);
      expect(locked).toBeNull();
      // The browser frees it first and sends the key afterwards
      now.mockReturnValue(10_100);
      expect(press('Escape').defaultPrevented).toBe(true);
      now.mockReturnValue(10_600);
      expect(press('Escape').defaultPrevented).toBe(false);
    } finally {
      now.mockRestore();
      Reflect.deleteProperty(document, 'pointerLockElement');
      Reflect.deleteProperty(document, 'exitPointerLock');
    }
  });
});
