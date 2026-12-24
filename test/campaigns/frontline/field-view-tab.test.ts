import { FieldView } from '@app/campaigns/frontline/site3d/field-view';
import { afterEach, describe, expect, it, vi } from 'vitest';

const pressTab = (): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);

  return event;
};

describe('FieldView, Tab while somebody speaks', () => {
  let view: FieldView | null = null;

  afterEach(() => {
    view?.dispose();
    view = null;
    document.body.innerHTML = '';
  });

  // The page would lose the focus to the browser, and that pauses the mission
  it('does not leave the page', () => {
    document.body.innerHTML = '<div id="panel"><div id="stage"></div></div>';
    const scene = { useSteer: vi.fn(), softenOutline: vi.fn(), aim: () => null, highlight: vi.fn(), look: vi.fn(), isBusy: false, lit: null };
    view = new FieldView({
      panel: document.querySelector<HTMLElement>('#panel')!,
      stage: document.querySelector<HTMLElement>('#stage')!,
      scene: scene as never,
      isShown: () => true,
      keys: () => new Map(),
      papers: () => [],
      spares: () => 0,
      callOut: () => undefined,
    });
    document.body.insertAdjacentHTML('beforeend', '<div class="dialog-overlay dialog-overlay--field"></div>');
    expect(pressTab().defaultPrevented).toBe(true);
  });
});
