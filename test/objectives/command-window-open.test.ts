import { afterEach, describe, expect, it } from 'vitest';
import { natsEuSandboxData } from '../../src/campaigns/nats-eu/sandbox';
import { natsEuScenario3Data } from '../../src/campaigns/nats-eu/scenario3';
import { CommandingManager } from '../../src/commanding/commanding-manager';
import { EventBus } from '../../src/events/event-bus';
import { ScenarioManager } from '../../src/scenario-manager';

/** Whether the wait step's window row is met when the window runs from startS to endS. */
function isMet(windowStartS: number, windowEndS: number): boolean {
  ScenarioManager.getInstance().settings = { ...natsEuSandboxData.settings, commanding: { windowStartS, windowEndS } };
  CommandingManager.getInstance();
  const wait = natsEuScenario3Data.objectives!.find((o) => o.id === 'confirm-window-open')!;

  return wait.conditions.find((c) => c.description === 'Command Window Open')!.params!.evaluator!();
}

describe('Campaign 2 mission 3: Wait for the Window', () => {
  afterEach(() => {
    CommandingManager.destroy();
    EventBus.destroy();
  });

  it('is not met before the command window opens', () => {
    expect(isMet(1120, 1500)).toBe(false);
  });

  it('is met while the command window is open', () => {
    expect(isMet(0, 1500)).toBe(true);
  });
});
