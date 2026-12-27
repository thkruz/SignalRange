/**
 * Continuing a mission restores the plant while the scenario clock still stands at zero, and the clock jumps to the saved
 * time after that. The time before the save was already lived through once: it may not drain the battery a second time.
 */

import { frontlineScenario16Data } from '@app/campaigns/frontline/scenario16';
import { EventBus } from '@app/events/event-bus';
import { PhysicalPlantService as Service } from '@app/physical/physical-plant-service';
import { collectManagerStates, restoreManagerStates } from '@app/scenarios/checkpoint-manager-states';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootScenario, tick } from '../campaigns/frontline-completion-support';

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: { getInstance: () => ({ objectivesManager: { getObjectiveState: () => undefined } }), hasInstance: () => true, destroy: () => undefined },
}));

beforeEach(() => {
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(1);
});
afterEach(() => {
  Service.destroy();
  EventBus.destroy();
});

const charge = (svc: Service): number => svc.plant.getPowerReadings().socWh['power-station'];

/** The order of base-page: new page, clock at zero, managers restored, then the clock jumps to the saved time */
function continueMission(): { before: number; svc: Service } {
  const first = bootScenario(frontlineScenario16Data);
  first.plant.setPartMode('vsat-modem', 'standby');
  tick(1080);
  const before = charge(first);
  const saved = JSON.parse(JSON.stringify(collectManagerStates()));
  const savedMs = SimClock.nowMs();
  Service.destroy();
  SimClock.reset();
  const svc = bootScenario(frontlineScenario16Data);
  restoreManagerStates(saved);
  SimClock.setScenarioNowMs(savedMs);

  return { before, svc };
}

describe('plant after the clock jump of a continued mission', () => {
  it('keeps the saved battery charge', () => {
    const { before, svc } = continueMission();
    expect(SimClock.scenarioElapsedMs()).toBeGreaterThanOrEqual(1_080_000);
    tick(1);
    expect(Math.abs(before - charge(svc))).toBeLessThan(0.1);
  });

  it('drains at the normal rate after that', () => {
    const { before, svc } = continueMission();
    tick(361);
    // 115 W for six minutes
    expect(before - charge(svc)).toBeCloseTo(11.5, 1);
  });
});
