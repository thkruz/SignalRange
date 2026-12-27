/**
 * M21 S4 completion: a staged normal terminal recovery, then one obstruction injected only after
 * the recovery was observed, an inspected removal and a fresh verification; restarting resets the
 * recovery interval; a checkpoint mid-scenario restores the stage without a second obstruction.
 */

import { frontlineScenario4Data } from '@app/campaigns/frontline/scenario4';
import { EventBus } from '@app/events/event-bus';
import { CountdownHold } from '@app/objectives/countdown-hold';
import type { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { PhysicalPlantService as Service } from '@app/physical/physical-plant-service';
import { collectManagerStates, restoreManagerStates } from '@app/scenarios/checkpoint-manager-states';
import { buildFieldDiagnosis } from '@app/scoring/field-diagnosis';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootScenario, driveObjectives, type ObjectiveStates, tick, unmet } from './frontline-completion-support';

const objectives = vi.hoisted(() => ({ states: new Map<string, { isActive: boolean; isCompleted: boolean }>() }));

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: () => ({
      objectivesManager: {
        getObjectiveState: (id: string) => objectives.states.get(id),
        getObjectiveStates: () => [...objectives.states].map(([id, state]) => ({ ...state, objective: obj(id) })),
      },
    }),
    hasInstance: () => true,
    destroy: () => undefined,
  },
}));

const states = objectives.states as ObjectiveStates;
const data = frontlineScenario4Data;
const obj = (id: string) => data.objectives.find((o) => o.id === id) as NonNullable<(typeof data.objectives)[number]>;
const incomplete = (svc: PhysicalPlantService, id: string): string[] => unmet(obj(id) as never, svc);

const FAULT = 'c6-s4-terminal-obstruction';
const startObjective = (id: string) => states.set(id, { isActive: true, isCompleted: false });

function waitForRecovery(svc: PhysicalPlantService): void {
  tick(20);
  svc.services?.takeSample('skylink', 'registration', 'local-probe');
  tick(100);
  svc.services?.takeSample('skylink', 'registration', 'local-probe');
}

function lastRunId(svc: PhysicalPlantService): string {
  return [...(svc.workloads?.getRuns() ?? [])].reverse().find((r) => r.status === 'supported' && !r.invalidatedBy)?.id ?? '';
}

function acts(svc: PhysicalPlantService): Record<string, () => void> {
  return {
    's4-identify-recovery': () => {
      svc.plant.inspect('skylink-dish');
    },
    's4-observe-recovery': () => {
      waitForRecovery(svc);
    },
    's4-recognize-persistence': () => {
      tick(12);
      svc.services?.takeSample('skylink', 'registration', 'local-probe');
      svc.services?.takeSample('skylink', 'application', 'endpoint-report');
    },
    's4-inspect-environment': () => {
      svc.plant.goOutside();
      svc.plant.inspect('skylink-dish');
    },
    's4-correct-environment': () => {
      svc.plant.removeNet('skylink-dish');
      svc.plant.returnInside();
    },
    's4-verify-environment-result': () => {
      tick(120);
      const start = svc.workloads?.start('ola-check', 'skylink');
      expect(start?.ok).toBe(true);
      const fin = svc.workloads?.waitForRun(start?.ok ? start.run.id : '');
      expect(fin?.status, JSON.stringify(fin)).toBe('supported');
      const log = svc.evidence?.entries() ?? [];
      const res = svc.records?.submit('environment-report', {
        recovery: { cites: log.filter((e) => e.kind === 'observation').map((e) => e.id) },
        condition: { value: 'obstruction' },
        correction: { cites: log.filter((e) => e.kind === 'action').map((e) => e.id) },
        verified: { value: lastRunId(svc) },
      });
      expect(res?.ok, JSON.stringify(res?.validation.fields.filter((f) => !f.ok))).toBe(true);
    },
  };
}

beforeEach(() => {
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(5);
  states.clear();
});

afterEach(() => {
  CountdownHold.reset();
  Service.destroy();
  EventBus.destroy();
});

describe('M21 S4 completion', () => {
  it('has no placeholder gates and no objective passes before the player acts', () => {
    expect(data.mechanicTodos).toEqual([]);
    expect(JSON.stringify(data.objectives)).not.toContain('pending:');
    const svc = bootScenario(data);
    startObjective('s4-identify-recovery');
    tick();
    for (const o of data.objectives) {
      expect(unmet(o as never, svc).length, `${o.id} must not pass on its own`).toBeGreaterThan(0);
    }
  });

  it('completes every objective in order', () => {
    const svc = bootScenario(data);
    const done = driveObjectives(data, svc, states, acts(svc));
    expect(done).toEqual(data.objectives.map((o) => o.id));
    expect(svc.events?.hasFired('s4-recovery-start')).toBe(true);
    expect(svc.events?.hasFired('s4-obstruction')).toBe(true);
    expect(svc.plant.getFaults().some((f) => f.id === FAULT)).toBe(false);
  });

  it('keeps the terminal up through a slow first step and waits for a new Up reading', () => {
    const svc = bootScenario(data);
    startObjective('s4-identify-recovery');
    tick(600);
    expect(svc.events?.hasFired('s4-recovery-start')).toBe(false);
    expect(svc.services?.takeSample('skylink', 'registration', 'local-probe')?.value).toBe('up');
    startObjective('s4-observe-recovery');
    tick(20);
    expect(svc.services?.takeSample('skylink', 'registration', 'local-probe')?.value).toBe('down');
    expect(incomplete(svc, 's4-observe-recovery')).toHaveLength(1);
    tick(100);
    expect(incomplete(svc, 's4-observe-recovery')).toHaveLength(1);
    svc.services?.takeSample('skylink', 'registration', 'local-probe');
    expect(incomplete(svc, 's4-observe-recovery')).toEqual([]);
  });

  it('leaves a healthy interval after the recovery dialog, including a pending clip', () => {
    const svc = bootScenario(data);
    startObjective('s4-recognize-persistence');
    CountdownHold.set('dialog-pending', true);
    tick(30);
    CountdownHold.set('dialog', true);
    CountdownHold.set('dialog-pending', false);
    tick(60);
    expect(svc.events?.hasFired('s4-obstruction')).toBe(false);
    CountdownHold.set('dialog', false);
    tick(8);
    expect(svc.events?.hasFired('s4-obstruction')).toBe(false);
    tick(4);
    expect(svc.events?.hasFired('s4-obstruction')).toBe(true);
  });

  it('accepts an old completed restart without rebooting again during observation', () => {
    const svc = bootScenario(data);
    startObjective('s4-observe-recovery');
    tick(120);
    const saved = JSON.parse(JSON.stringify(svc.getState()));
    saved.events.anchors = [['s4-identify-recovery', 0]];
    Service.destroy();
    const again = bootScenario(data);
    again.restoreState(saved);
    tick(2);
    expect(again.services?.takeSample('skylink', 'registration', 'local-probe')?.value).toBe('up');
    expect(incomplete(again, 's4-observe-recovery')).toEqual([]);
  });

  it('skips an absent restart in saves past observation', () => {
    const svc = bootScenario(data);
    const state = JSON.parse(JSON.stringify(svc.getState()));
    states.set('s4-observe-recovery', { isActive: false, isCompleted: true });
    startObjective('s4-recognize-persistence');
    svc.restoreState(state);
    tick(2);
    expect(svc.events?.hasFired('s4-recovery-start')).toBe(false);
    expect(svc.services?.takeSample('skylink', 'registration', 'local-probe')?.value).toBe('up');
  });

  it('stages a boot during observation and injects the net just once', () => {
    const svc = bootScenario(data);
    expect(svc.plant.getFaults().some((f) => f.id === FAULT)).toBe(false);
    startObjective('s4-observe-recovery');
    tick(12);
    expect(svc.events?.hasFired('s4-recovery-start')).toBe(true);
    expect(svc.services?.layers('skylink').find((l) => l.layer === 'registration')?.status).toBe('down');
    tick(200);
    expect(svc.services?.layers('skylink').find((l) => l.layer === 'registration')?.status).toBe('up');
    expect(svc.plant.getFaults().some((f) => f.id === FAULT)).toBe(false);
    expect(svc.events?.hasFired('s4-obstruction')).toBe(false);
    startObjective('s4-recognize-persistence');
    tick(12);
    expect(svc.plant.getFaults().filter((f) => f.id === FAULT)).toHaveLength(1);
    tick(300);
    expect(svc.plant.getFaults().filter((f) => f.id === FAULT)).toHaveLength(1);
  });

  it('does not complete the observation while the terminal is still starting, and a restart resets it', () => {
    const svc = bootScenario(data);
    startObjective('s4-observe-recovery');
    tick(20);
    svc.services?.takeSample('skylink', 'registration', 'local-probe');
    expect(incomplete(svc, 's4-observe-recovery')).toEqual(['Registration came back without another restart']);
    // A restart at t=60 starts a fresh 90 s boot; the first boot's finish at 90 s does not count
    tick(40);
    svc.plant.powerCycle('skylink-dish');
    tick(60);
    svc.services?.takeSample('skylink', 'registration', 'local-probe');
    expect(incomplete(svc, 's4-observe-recovery')).toEqual(['Registration came back without another restart']);
    // Boot plus satellite search takes up to 300 s in all
    tick(240);
    svc.services?.takeSample('skylink', 'registration', 'local-probe');
    expect(incomplete(svc, 's4-observe-recovery')).toEqual([]);
  });

  it('needs the persistent symptoms read after the obstruction', () => {
    const svc = bootScenario(data);
    startObjective('s4-observe-recovery');
    waitForRecovery(svc);
    startObjective('s4-recognize-persistence');
    tick(12);
    expect(incomplete(svc, 's4-recognize-persistence')).toEqual(['Registration read down after the recovery had finished', 'Remote operator reported the application down on CH2']);
    svc.services?.takeSample('skylink', 'application', 'workload-run');
    expect(incomplete(svc, 's4-recognize-persistence')).toContain('Remote operator reported the application down on CH2');
    acts(svc)['s4-recognize-persistence']();
    expect(incomplete(svc, 's4-recognize-persistence')).toEqual([]);
  });

  it('keeps the correction open until the net was inspected and removed', () => {
    const svc = bootScenario(data);
    driveObjectives(data, svc, states, acts(svc), { stopAfter: 's4-inspect-environment' });
    expect(incomplete(svc, 's4-correct-environment').length).toBeGreaterThan(0);
    acts(svc)['s4-correct-environment']();
    expect(incomplete(svc, 's4-correct-environment')).toEqual([]);
  });

  it('does not accept the check made before the correction as verification', () => {
    const svc = bootScenario(data);
    driveObjectives(data, svc, states, acts(svc), { stopAfter: 's4-inspect-environment' });
    svc.workloads?.start('ola-check', 'skylink');
    acts(svc)['s4-correct-environment']();
    expect(incomplete(svc, 's4-verify-environment-result')[0]).toContain('Fresh application check');
  });

  it('restores a checkpoint taken after the obstruction without a second one', () => {
    const svc = bootScenario(data);
    driveObjectives(data, svc, states, acts(svc), { stopAfter: 's4-recognize-persistence' });
    const saved = JSON.parse(JSON.stringify(collectManagerStates()));
    Service.destroy();
    const again = bootScenario(data);
    restoreManagerStates(saved);
    tick(3);
    expect(again.plant.getFaults().filter((f) => f.id === FAULT)).toHaveLength(1);
    expect(again.events?.hasFired('s4-recovery-start')).toBe(true);
    expect(again.events?.hasFired('s4-obstruction')).toBe(true);
    expect(incomplete(again, 's4-recognize-persistence')).toEqual([]);
    acts(again)['s4-inspect-environment']();
    acts(again)['s4-correct-environment']();
    expect(incomplete(again, 's4-correct-environment')).toEqual([]);
  });

  it('keeps a recovery route: a net removed blind still lets inspection and correction complete (the debrief charges it)', () => {
    const svc = bootScenario(data);
    driveObjectives(data, svc, states, acts(svc), { stopAfter: 's4-recognize-persistence' });
    svc.plant.goOutside();
    svc.plant.removeNet('skylink-dish');
    svc.plant.returnInside();
    expect(svc.plant.getFaults().some((f) => f.id === FAULT)).toBe(false);
    startObjective('s4-inspect-environment');
    expect(incomplete(svc, 's4-inspect-environment')).toEqual([]);
    states.set('s4-inspect-environment', { isActive: true, isCompleted: true });
    startObjective('s4-correct-environment');
    expect(incomplete(svc, 's4-correct-environment')).toEqual([]);
  });

  it('grades the debrief: an inspected removal is a supported fix, a blind one is not', () => {
    const source = (svc: PhysicalPlantService) => ({ field: { evidence: svc.evidence, plant: svc.plant }, config: () => svc.plant.getConfig() });
    const supported = bootScenario(data);
    driveObjectives(data, supported, states, acts(supported), { stopAfter: 's4-correct-environment' });
    const good = buildFieldDiagnosis(source(supported), 100);
    expect(good?.summary.supportedFixes).toBe(1);
    expect(good?.summary.unsupportedFixes).toBe(0);
    Service.destroy();
    EventBus.destroy();
    SimClock.reset();
    states.clear();

    const blind = bootScenario(data);
    startObjective('s4-recognize-persistence');
    tick(12);
    blind.plant.goOutside();
    blind.plant.removeNet('skylink-dish');
    blind.plant.returnInside();
    const bad = buildFieldDiagnosis(source(blind), 100);
    expect(bad?.summary.unsupportedFixes).toBe(1);
  });
});
