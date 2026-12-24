import { vi } from 'vitest';

vi.mock('draggabilly', () => ({
  default: vi.fn(function () {
    return { on: vi.fn() };
  }),
}));

import { DraggableBox } from '../../src/engine/ui/draggable-box';
import { EventBus } from '../../src/events/event-bus';

class TestBox extends DraggableBox {
  constructor() {
    super('test-box', { title: 'Test' });
    this.onOpen();
  }

  protected getBoxContentHtml(): string {
    return '<p>content</p>';
  }
}

/**
 * Phase 27 (nats-r2 s14-F2, s24-F5): a box re-centred on every open, so the
 * checklist came back over the console wherever the player had dragged it.
 */
describe('DraggableBox placement', () => {
  beforeEach(() => {
    EventBus.destroy();
    document.body.innerHTML = '<div id="root"></div>';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    EventBus.destroy();
  });

  it('centres on the first open', () => {
    const box = new TestBox();
    box.open();
    const el = document.getElementById('test-box')!;

    expect(el.style.left).toBe('800px');
    expect(el.style.top).toBe('450px');
  });

  it('forgets the windows of a finished mission, which the page threw away', () => {
    const { all_: all } = DraggableBox as unknown as { all_: Set<DraggableBox> };
    const old = new TestBox();
    document.body.innerHTML = '<div id="root"></div>';
    const box = new TestBox();
    expect([all.has(old), all.has(box)]).toEqual([false, true]);

    box.destroy();
    expect(all.has(box)).toBe(false);
    expect(document.getElementById('test-box')).toBeNull();
  });

  it('leaves a touch on a button or on the page to the browser, and drags by the bar', () => {
    const box = new TestBox();
    box.open();
    const el = document.getElementById('test-box') as HTMLElement;
    const taken = vi.fn();
    el.addEventListener('touchstart', taken);
    const touch = (selector: string): void => void el.querySelector(selector)?.dispatchEvent(new Event('touchstart', { bubbles: true }));
    touch('.draggable-box__content');
    touch('.draggable-box__close-btn');
    expect(taken).not.toHaveBeenCalled();
    touch('.draggable-box__title');
    expect(taken).toHaveBeenCalledOnce();
  });

  it('reopens where the player dragged it', () => {
    const box = new TestBox();
    box.open();
    const el = document.getElementById('test-box')!;

    // Draggabilly writes left/top when a drag ends
    el.style.left = '1200px';
    el.style.top = '120px';
    box.close();
    box.open();

    expect(el.style.left).toBe('1200px');
    expect(el.style.top).toBe('120px');
  });

  it('centres again if the remembered position is now off-screen', () => {
    const box = new TestBox();
    box.open();
    const el = document.getElementById('test-box')!;
    el.style.left = '3000px';
    box.close();
    box.open();

    expect(el.style.left).toBe('800px');
  });
});
