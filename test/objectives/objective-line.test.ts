import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const game = vi.hoisted(() => ({ isImmersive: true, states: [] as unknown[] }));
vi.mock('@app/scenario-manager', () => ({ ScenarioManager: { getInstance: () => ({ settings: { isFieldImmersive: game.isImmersive } }) } }));
vi.mock('@app/objectives/objectives-manager', () => ({ ObjectivesManager: { hasInstance: () => true, getInstance: () => ({ getObjectiveStates: () => game.states }) } }));

import { DONE_MS, LINE_MS, ObjectiveLine, objectiveLineText } from '@app/objectives/objective-line';
import type { ObjectiveState } from '@app/objectives/objective-types';

type Row = { description: string; done?: boolean; hidden?: boolean; next?: string };
const objective = (id: string, title: string, rows: Row[], state: Partial<ObjectiveState> = {}): ObjectiveState =>
  ({
    objective: { id, title, conditions: rows },
    isActive: true,
    isCompleted: false,
    isFailed: false,
    conditionStates: rows.map((r) => ({ condition: { type: 'custom', ...r }, isMaintenanceComplete: r.done === true })),
    ...state,
  }) as unknown as ObjectiveState;
const line = (): HTMLElement | null => document.querySelector('.objective-line');
const isShown = (): boolean => line()?.classList.contains('is-shown') === true;
const press = (key: string, on: Element = document.body): boolean => on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

describe('objective line', () => {
  let first: ObjectiveState;
  beforeEach(() => {
    vi.useFakeTimers();
    game.isImmersive = true;
    first = objective('a', 'Read the lights', [{ description: 'Look at the router' }, { description: 'Look at the switch' }]);
    game.states = [first];
    ObjectiveLine.install();
  });
  afterEach(() => {
    ObjectiveLine.dispose();
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('says the task and its first open row, as on the checklist', () => {
    expect(objectiveLineText([first])).toEqual({ title: 'Read the lights', next: 'Look at the router', more: 0 });
    const rows = [
      { description: 'Done row', done: true },
      { description: 'Never shown', hidden: true },
      { description: 'Open row', next: 'Go outside' },
    ];
    expect(objectiveLineText([objective('x', 'T', rows, { isCompleted: true }), objective('b', 'B', rows), first])).toEqual({ title: 'B', next: 'Go outside', more: 1 });
    expect(objectiveLineText([objective('z', 'Later', rows, { isActive: false })])).toBeNull();
  });

  it('stays about seven seconds, and comes back when the next row opens', () => {
    vi.advanceTimersByTime(300);
    expect(line()?.textContent).toContain('Look at the router');
    vi.advanceTimersByTime(LINE_MS - 500);
    expect(isShown()).toBe(true);
    vi.advanceTimersByTime(900);
    expect(isShown()).toBe(false);
    (first.conditionStates[0] as { isMaintenanceComplete: boolean }).isMaintenanceComplete = true;
    vi.advanceTimersByTime(300);
    expect(isShown()).toBe(true);
    expect(line()?.textContent).toContain('Look at the switch');
  });

  it('comes back on O and Tab, but not while a field is typed in', () => {
    const field = document.body.appendChild(document.createElement('input'));
    vi.advanceTimersByTime(LINE_MS + 1500);
    expect(line()?.textContent).toBe('');
    field.focus();
    press('o', field);
    expect(isShown()).toBe(false);
    field.blur();
    for (const key of ['o', 'Tab']) {
      press(key);
      expect(isShown()).toBe(true);
      vi.advanceTimersByTime(LINE_MS + 1500);
      expect(isShown()).toBe(false);
    }
  });

  it('ticks a finished task off before it shows the next one', () => {
    vi.advanceTimersByTime(300);
    Object.assign(first, { isActive: false, isCompleted: true });
    game.states = [first, objective('b', 'Compare', [{ description: 'Run the check' }])];
    EventBus.getInstance().emit(Events.OBJECTIVE_COMPLETED, { objectiveId: 'a' } as never);
    vi.advanceTimersByTime(300);
    expect(line()?.classList.contains('is-done')).toBe(true);
    expect(line()?.textContent).toBe('Done: Read the lights');
    vi.advanceTimersByTime(DONE_MS + 300);
    expect(line()?.classList.contains('is-done')).toBe(false);
    expect(line()?.textContent).toContain('Run the check');
  });

  it('waits behind a window, is polite, and is not there in other missions', () => {
    expect(line()?.getAttribute('aria-live')).toBe('polite');
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.className = 'modal';
    dialog.getClientRects = () => [{}] as unknown as DOMRectList;
    vi.advanceTimersByTime(20000);
    expect(isShown()).toBe(false);
    dialog.remove();
    vi.advanceTimersByTime(300);
    expect(isShown()).toBe(true);
    game.isImmersive = false;
    ObjectiveLine.install();
    expect(line()).toBeNull();
  });
});
