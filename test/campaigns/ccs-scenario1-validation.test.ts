/**
 * Campaign 4 (CCS) Scenario 1 failover timing gate.
 *
 * The primary jam string trips because the operator reached the failover step,
 * not because the mission clock passed a fixed second. A fast player must still
 * get the whole 1:30 / 3:00 countdown after the trip.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ nowMs: 0 }));
const sim = vi.hoisted(() => ({ groundStations: [] as unknown[], active: new Set<string>() }));
const scenarioSettings = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));

vi.mock('@app/simulation/mission-clock', () => ({
  missionNowMs: () => clock.nowMs,
  addSkippedTime: () => undefined,
  getSkippedMs: () => 0,
}));

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: () => ({
      groundStations: sim.groundStations,
      satellites: [],
      objectivesManager: { getObjectiveState: (id: string) => ({ isActive: sim.active.has(id), isCompleted: false }) },
      getSatsByAzEl: () => [],
      getSatByNoradId: () => null,
      isDeveloperMode: false,
      update: () => undefined,
      draw: () => undefined,
      sync: () => undefined,
    }),
    destroy: () => undefined,
  },
}));

vi.mock('@app/scenario-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@app/scenario-manager')>();

  return {
    ...actual,
    ScenarioManager: {
      getInstance: () => ({ settings: scenarioSettings.settings }),
    },
  };
});

import { sandstormGroundStation } from '@app/campaigns/ccs/ground-stations';
import { ccsScenario1Data } from '@app/campaigns/ccs/scenario1';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { HardwareFaultManager } from '@app/faults/hardware-fault-manager';
import type { Milliseconds } from 'ootk';

interface FaultEvent {
  id: string;
  startTime: number;
  startAfterObjectiveId?: string;
}

const settings = ccsScenario1Data.settings;
const trip = (settings.hardwareFaultEvents as FaultEvent[])[0];
const failover = (ccsScenario1Data.objectives ?? []).find((o) => o.id === 'failover-backup')!;
const jamModems = sandstormGroundStation.transmitters![0].modems;

describe('ccs scenario 1: failover timing', () => {
  const tick = () => EventBus.getInstance().emit(Events.UPDATE, 16 as Milliseconds);

  afterEach(() => {
    HardwareFaultManager.destroy();
    EventBus.destroy();
    sim.groundStations = [];
    sim.active.clear();
  });

  it('measures the penalty from the countdown start and keeps the full countdown after the trip', () => {
    expect(failover.timerStartTrigger).toBe('on-activate');
    expect(failover.timePenalty?.sinceActivation).toBe(true);
    expect(trip.startAfterObjectiveId).toBe('failover-backup');
    // The trip comes within seconds of the countdown start, so nearly all of the 1:30 and 3:00 remain
    expect(trip.startTime).toBeLessThanOrEqual(10);
    expect(failover.timePenalty!.elapsedTimeThreshold - trip.startTime).toBeGreaterThanOrEqual(80);
    expect(failover.timeLimitSeconds! - trip.startTime).toBeGreaterThanOrEqual(170);
  });

  it('trips TX 1 relative to the objective opening, however late or early that is', () => {
    for (const openedAtS of [60, 100, 400]) {
      const modems = jamModems.map((m) => ({
        modem_number: m.modem_number,
        isPowered: true,
        isFaulted: false,
        isTransmitting: m.modem_number === 1,
        isTransmittingSwitchUp: m.modem_number === 1,
      }));
      sim.groundStations = [{ state: { id: 'SS-01' }, transmitters: [{ state: { activeModem: 1, modems } }] }];
      scenarioSettings.settings = settings as unknown as Record<string, unknown>;
      sim.active.clear();
      clock.nowMs = 0;
      const manager = HardwareFaultManager.getInstance();

      // Fixed-clock trip time (150 s) passes with the objective not open: nothing trips
      clock.nowMs = Math.min(openedAtS - 1, 200) * 1000;
      tick();
      expect(manager.isTripped(trip.id), `before open at ${openedAtS}`).toBe(false);

      sim.active.add('failover-backup');
      clock.nowMs = openedAtS * 1000;
      tick();
      clock.nowMs = (openedAtS + trip.startTime - 1) * 1000;
      tick();
      expect(manager.isTripped(trip.id), `just before trip at ${openedAtS}`).toBe(false);
      clock.nowMs = (openedAtS + trip.startTime) * 1000;
      tick();
      expect(manager.isTripped(trip.id), `at trip at ${openedAtS}`).toBe(true);
      expect(modems[0]).toMatchObject({ isFaulted: true, isTransmitting: false });

      HardwareFaultManager.destroy();
      EventBus.destroy();
    }
  });
});
