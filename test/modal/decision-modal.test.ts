import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/events/event-bus';
import { DecisionDismissedData, DecisionShowData, Events } from '../../src/events/events';
import { DecisionModal } from '../../src/modal/decision-modal';

vi.mock('../../src/game-menu/display-viewport', () => ({ displayViewport: () => ({ width: 1280, height: 720 }) }));

vi.mock('../../src/engine/ui/draggable-box', () => ({
  DraggableBox: class MockDraggableBox {
    protected boxId: string;
    protected width: string;
    protected title: string;
    protected boxEl: HTMLElement | null = null;
    private static maxZIndex_ = 100;

    constructor(id: string, options: { width: string; title: string }) {
      this.boxId = id;
      this.width = options.width;
      this.title = options.title;
    }

    static increaseMaxZIndex(): number {
      return ++MockDraggableBox.maxZIndex_;
    }

    protected onOpen(): void {
      this.boxEl ??= document.getElementById(this.boxId);
      document.getElementById(`${this.boxId}-close`)?.addEventListener('click', () => this.close());
    }

    close(): void {
      if (this.boxEl) this.boxEl.style.display = 'none';
    }
  },
}));

const show: DecisionShowData = {
  objectiveId: 'call-the-path',
  conditionIndex: 0,
  prompt: 'Which one do I send them after?',
  options: ['A', 'B', 'C', 'D'],
  pointPenalty: 5,
  evidence: [],
};

describe('DecisionModal placement and Escape', () => {
  let rowHeight: number;

  beforeEach(() => {
    rowHeight = 150;
    // The box is as tall as its rendered options: 0 until render_ has filled them
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.id === 'decision-modal' ? this.querySelectorAll('.quiz-option-btn').length * rowHeight : 0;
      },
    });
    DecisionModal.getInstance();
  });

  afterEach(() => {
    DecisionModal.destroy();
    document.body.innerHTML = '';
    Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
  });

  it('centres on the rendered height, not the empty shell', () => {
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    const top = parseFloat(document.getElementById('decision-modal')!.style.top);
    // 4 options x 150 = 600 tall in a 720 viewport: (720 - 600) / 2 = 60, never the empty-shell 360
    expect(top).toBe(60);
  });

  it('never lets a tall box run past the bottom edge', () => {
    rowHeight = 300;
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    const top = parseFloat(document.getElementById('decision-modal')!.style.top);
    expect(top).toBe(8);
  });

  it('Escape closes an unanswered decision, reports it dismissed, and marks the event handled', () => {
    const dismissed = vi.fn<(d: DecisionDismissedData) => void>();
    EventBus.getInstance().on(Events.DECISION_DISMISSED, dismissed);
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);

    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    document.body.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(document.getElementById('decision-modal')!.style.display).toBe('none');
    expect(dismissed).toHaveBeenCalledWith({ objectiveId: 'call-the-path', conditionIndex: 0 });
    EventBus.getInstance().off(Events.DECISION_DISMISSED, dismissed);
  });

  it('Escape does nothing once the decision is closed', () => {
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    document.getElementById('decision-modal-close')!.click();
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
