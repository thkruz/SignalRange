import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindPartMenu, PartMenu } from '../../src/site3d/interaction/menu';

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  PartMenu.close(false);
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup() {
  const outer = document.createElement('div');
  const root = document.createElement('div');
  const part = document.createElement('button');
  part.className = 'part';
  root.append(part);
  outer.append(root);
  document.body.append(outer);
  const open = vi.spyOn(PartMenu, 'open').mockImplementation(() => undefined as never);
  bindPartMenu(root, '.part', (anchor) => ({ anchor, model: { items: [{}] } }) as never);
  const send = (el: Element, type: string, x = 0): void => {
    const ev = new MouseEvent(type, { bubbles: true, clientX: x });
    Object.defineProperties(ev, { pointerType: { value: 'touch' }, pointerId: { value: 1 } });
    el.dispatchEvent(ev);
  };
  send(part, 'pointerdown');

  return { outer, root, part, send, open };
}

describe('long press on a part', () => {
  it('opens the menu when the finger stays', () => {
    const { open } = setup();
    vi.advanceTimersByTime(2000);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each(['pointerup', 'pointercancel'])('is off after %s on an element that holds the pointer above the parts', (type) => {
    const { outer, send, open } = setup();
    send(outer, type);
    vi.advanceTimersByTime(2000);
    expect(open).not.toHaveBeenCalled();
  });

  it('is off when a drag takes the movement before it reaches the parts', () => {
    const { outer, part, send, open } = setup();
    outer.addEventListener('pointermove', (ev) => ev.stopPropagation(), true);
    send(part, 'pointermove', 200);
    vi.advanceTimersByTime(2000);
    expect(open).not.toHaveBeenCalled();
  });

  it('is off when the view is torn down', () => {
    const { outer, root, open } = setup();
    outer.removeChild(root);
    vi.advanceTimersByTime(2000);
    expect(open).not.toHaveBeenCalled();
  });
});
