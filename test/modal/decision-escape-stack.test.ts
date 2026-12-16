import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/events/event-bus';
import { DecisionShowData, Events } from '../../src/events/events';

/**
 * One Escape closes one thing: a decision opened above the Checklist (or a report
 * form) closes, and the html box under it stays open (issue 301).
 */

vi.mock('../../src/game-menu/display-viewport', () => ({ displayViewport: () => ({ width: 1280, height: 720 }) }));
vi.mock('../../src/objectives/objectives-manager', () => ({ ObjectivesManager: { registerOpenedBox: vi.fn() } }));
vi.mock('../../src/sound/sound-manager', () => ({ default: { getInstance: () => ({ play: vi.fn() }) } }));
vi.mock('../../src/presentation/transitions', () => ({ revealActiveObjective: vi.fn(), updateChecklistWithMotion: vi.fn() }));
vi.mock('../../src/presentation/minimal-hud/minimal-hud-policy', () => ({ minimalHudShown: () => false }));

vi.mock('../../src/engine/ui/draggable-box', () => ({
  DraggableBox: class MockDraggableBox {
    protected boxId: string;
    protected width: string;
    protected title: string;
    protected boxEl: HTMLElement | null = null;
    private static maxZIndex_ = 100;

    constructor(id: string, options: { width?: string; title: string; boxContentHtml?: string }) {
      this.boxId = id;
      this.width = options.width ?? '';
      this.title = options.title;
      if (options.boxContentHtml !== undefined) {
        // DraggableHtmlBox: build its DOM the way the real base class does
        const el = document.createElement('div');
        el.id = id;
        el.className = 'draggable-box';
        el.innerHTML = options.boxContentHtml;
        el.style.zIndex = MockDraggableBox.increaseMaxZIndex().toString();
        document.body.appendChild(el);
      }
    }

    static increaseMaxZIndex(): number {
      return ++MockDraggableBox.maxZIndex_;
    }

    protected onOpen(): void {
      this.boxEl ??= document.getElementById(this.boxId);
    }

    close(): void {
      if (this.boxEl) {
        this.boxEl.style.display = 'none';
      }
    }
  },
}));

import { DecisionModal } from '../../src/modal/decision-modal';
import { DraggableHtmlBox } from '../../src/modal/draggable-html-box';

const show: DecisionShowData = {
  objectiveId: 'call-the-path',
  conditionIndex: 0,
  prompt: 'Which one do I send them after?',
  options: ['A', 'B', 'C', 'D'],
  pointPenalty: 5,
  evidence: [],
};

const esc = (): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
  document.body.dispatchEvent(event);
  return event;
};

describe('Escape with a decision above an open html box', () => {
  beforeEach(() => {
    DecisionModal.getInstance();
  });

  afterEach(() => {
    DecisionModal.destroy();
    document.body.innerHTML = '';
  });

  it('closes only the decision; the Checklist under it stays open', () => {
    const checklist = new DraggableHtmlBox('Checklist', 'checklist');
    EventBus.getInstance().emit(Events.DECISION_SHOW, show);
    const decisionEl = document.getElementById('decision-modal')!;
    const checklistEl = document.getElementById('draggable-html-box-checklist')!;
    expect(Number(decisionEl.style.zIndex)).toBeGreaterThan(Number(checklistEl.style.zIndex));

    const event = esc();
    expect(event.defaultPrevented).toBe(true);
    expect(decisionEl.style.display).toBe('none');
    expect(checklist.isOpen).toBe(true);
    expect(checklistEl.style.display).not.toBe('none');

    // The next press reaches the Checklist
    esc();
    expect(checklist.isOpen).toBe(false);
  });

  it('a handled Escape from any other owner (a confirm dialog) leaves the html box open', () => {
    const checklist = new DraggableHtmlBox('Checklist', 'checklist');
    const takeIt = (e: KeyboardEvent): void => e.preventDefault();
    document.addEventListener('keydown', takeIt, true);
    esc();
    document.removeEventListener('keydown', takeIt, true);
    expect(checklist.isOpen).toBe(true);
  });
});
