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

  it('pins a box taller than the viewport to the top margin', () => {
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

  const esc = (): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    document.body.dispatchEvent(event);
    return event;
  };
  const graded = (correct: boolean) => ({
    objectiveId: 'call-the-path',
    conditionIndex: 0,
    optionIndex: 0,
    correct,
    evidenced: true,
    missingEvidence: [],
    attempts: 1,
    pointsDeducted: correct ? 0 : 5,
  });

  it('Escape leaves the decision alone while a native dialog (pause menu) is open', () => {
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    const dlg = document.createElement('dialog');
    dlg.setAttribute('open', '');
    document.body.appendChild(dlg);
    const event = esc();
    expect(event.defaultPrevented).toBe(false);
    expect(document.getElementById('decision-modal')!.style.display).not.toBe('none');
  });

  it('Escape leaves the decision alone while a popup sits above it', () => {
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    const popup = document.createElement('div');
    popup.className = 'draggable-box';
    popup.style.zIndex = '99999';
    document.body.appendChild(popup);
    const event = esc();
    expect(event.defaultPrevented).toBe(false);
    expect(document.getElementById('decision-modal')!.style.display).not.toBe('none');
  });

  it('Escape acts as Continue after a correct answer', () => {
    const resolved = vi.fn();
    EventBus.getInstance().on(Events.DECISION_RESOLVED, resolved);
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    EventBus.getInstance().emit(Events.DECISION_GRADED, graded(true));
    const event = esc();
    expect(event.defaultPrevented).toBe(true);
    expect(document.getElementById('decision-modal')!.style.display).toBe('none');
    expect(resolved).toHaveBeenCalledTimes(1);
    EventBus.getInstance().off(Events.DECISION_RESOLVED, resolved);
  });

  it('a closed modal whose inner box keeps its z-index does not count as a popup above', () => {
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    const container = document.createElement('div');
    container.style.display = 'none';
    const inner = document.createElement('div');
    inner.className = 'draggable-box';
    inner.style.zIndex = '99999';
    container.appendChild(inner);
    document.body.appendChild(container);
    const event = esc();
    expect(event.defaultPrevented).toBe(true);
    expect(document.getElementById('decision-modal')!.style.display).toBe('none');
  });

  it('re-clamps the box after graded feedback grows it past the bottom edge', () => {
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    const box = document.getElementById('decision-modal')!;
    box.style.top = '100px';
    // 600 tall at top 100 in a 720 viewport overflows by 100 + 600 - 712 = -12 (fits), so grow it
    rowHeight = 200;
    EventBus.getInstance().emit(Events.DECISION_GRADED, graded(false));
    // 800 tall: bottom limit 712, overflow 188, top pulled to max(8, 100 - 188) = 8
    expect(parseFloat(box.style.top)).toBe(8);
  });

  it('a held Escape (auto-repeat) does not dismiss the decision', () => {
    const dismissed = vi.fn<(d: DecisionDismissedData) => void>();
    EventBus.getInstance().on(Events.DECISION_DISMISSED, dismissed);
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    const event = new KeyboardEvent('keydown', { key: 'Escape', repeat: true, cancelable: true, bubbles: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(document.getElementById('decision-modal')!.style.display).not.toBe('none');
    expect(dismissed).not.toHaveBeenCalled();
    EventBus.getInstance().off(Events.DECISION_DISMISSED, dismissed);
  });

  it('Escape hands focus back to the control that had it before the decision opened', () => {
    const openQuiz = document.createElement('button');
    openQuiz.textContent = 'Open Quiz';
    document.body.appendChild(openQuiz);
    openQuiz.focus();
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    document.querySelector<HTMLButtonElement>('#decision-modal .quiz-option-btn')!.focus();
    expect(document.activeElement).not.toBe(openQuiz);
    esc();
    expect(document.activeElement).toBe(openQuiz);
  });

  it('Escape drops focus out of the hidden box when the opener is gone', () => {
    const openQuiz = document.createElement('button');
    document.body.appendChild(openQuiz);
    openQuiz.focus();
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    openQuiz.remove();
    const closeBtn = document.getElementById('decision-modal-close')!;
    closeBtn.focus();
    expect(document.activeElement).toBe(closeBtn);
    esc();
    expect(document.getElementById('decision-modal')!.contains(document.activeElement)).toBe(false);
  });

  it('Escape after a wrong answer dismisses the decision', () => {
    const dismissed = vi.fn<(d: DecisionDismissedData) => void>();
    EventBus.getInstance().on(Events.DECISION_DISMISSED, dismissed);
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    EventBus.getInstance().emit(Events.DECISION_GRADED, graded(false));
    esc();
    expect(document.getElementById('decision-modal')!.style.display).toBe('none');
    expect(dismissed).toHaveBeenCalledTimes(1);
    EventBus.getInstance().off(Events.DECISION_DISMISSED, dismissed);
  });
});
