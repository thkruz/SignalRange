import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { getCurrentState, scenarioData } = vi.hoisted(() => ({
  getCurrentState: vi.fn(),
  scenarioData: { id: 'scn-1' },
}));

vi.mock('@app/mission-runtime/modules', async () => ({
  ...(await import('@app/scenario-manager')),
  ...(await import('@app/simulation/simulation-manager')),
  ...(await import('@app/sync/storage')),
}));
vi.mock('@app/sync/storage', () => ({ syncManager: { getCurrentState } }));
vi.mock('@app/scenario-manager', () => ({ ScenarioManager: { getInstance: () => ({ data: scenarioData }) } }));
vi.mock('@app/campaigns/campaign-manager', () => ({ CampaignManager: { getInstance: () => ({ getCampaignForScenario: () => ({ id: 'camp-1' }) }) } }));

import { loadMissionRuntime } from '@app/mission-runtime';
import { FIXED_STEP_MS, SimClock } from '@app/simulation/sim-clock';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { manualClockEnabled, playerDelay } from '@app/testing/manual-clock';
import { burstAdvance, captureCheckpoint, installTestHook } from '@app/testing/sr-test-hook';
import { ReplaySession } from '@app/user-account/replay-session';

beforeAll(async () => {
  await loadMissionRuntime();
});

const state = {
  objectiveStates: [
    { isCompleted: true, objective: { id: 'a' } },
    { isCompleted: false, objective: { id: 'b' } },
  ],
};

describe('sr-test-hook', () => {
  const nodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    getCurrentState.mockReturnValue(state);
    ReplaySession.end();
    delete window.__srTest;
    delete window.__SR_START_CHECKPOINT__;
  });

  afterEach(() => {
    process.env.NODE_ENV = nodeEnv;
    delete window.__SR_MANUAL_CLOCK__;
    ReplaySession.end();
  });

  it('captureCheckpoint returns a detached copy with scenario, campaign and completed ids', () => {
    const cp = captureCheckpoint();

    expect(cp.scenarioId).toBe('scn-1');
    expect(cp.campaignId).toBe('camp-1');
    expect(cp.completedObjectiveIds).toEqual(['a']);
    expect(cp.state).toEqual(state);
    expect(cp.state).not.toBe(state);
  });

  it('installs window.__srTest and starts a replay from window.__SR_START_CHECKPOINT__ in development', () => {
    process.env.NODE_ENV = 'development';
    window.__SR_START_CHECKPOINT__ = { scenarioId: 'scn-1', state: state as never };
    installTestHook();

    expect(window.__srTest?.captureCheckpoint).toBeTypeOf('function');
    expect(ReplaySession.checkpointFor('scn-1')?.state).toBe(state);
    expect(ReplaySession.checkpointFor('other')).toBeNull();
  });

  it('does not start a replay when no checkpoint was supplied', () => {
    process.env.NODE_ENV = 'development';
    installTestHook();

    expect(window.__srTest).toBeDefined();
    expect(ReplaySession.isActive()).toBe(false);
  });

  it('is inert outside development builds', () => {
    process.env.NODE_ENV = 'production';
    window.__SR_MANUAL_CLOCK__ = true;
    window.__SR_START_CHECKPOINT__ = { scenarioId: 'scn-1', state: state as never };
    installTestHook();

    expect(manualClockEnabled()).toBe(false);
    expect(playerDelay(700)).toBe(700);
    expect(window.__srTest).toBeUndefined();
    expect(ReplaySession.isActive()).toBe(false);
  });

  describe('advance', () => {
    afterEach(() => {
      vi.restoreAllMocks();
      SimClock.reset();
    });

    function stubSim() {
      SimClock.reset();
      const sim = {
        advance: vi.fn(SimulationManager.prototype.advance),
        scheduler_: { canStep: vi.fn(() => true) },
        update: vi.fn(),
        dt: FIXED_STEP_MS,
        sync: vi.fn(),
      };
      vi.spyOn(SimulationManager, 'hasInstance').mockReturnValue(true);
      vi.spyOn(SimulationManager, 'getInstance').mockReturnValue(sim as never);
      return sim;
    }

    it('is exposed on window.__srTest', () => {
      process.env.NODE_ENV = 'development';
      installTestHook();
      expect(window.__srTest?.advance).toBe(burstAdvance);
    });

    it('keeps drawing without taking steps on a manually clocked page only', () => {
      process.env.NODE_ENV = 'development';
      const schedule = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1);
      const frame = Object.assign(Object.create(SimulationManager.prototype), { lastFrameTime: 0, draw: vi.fn(), advance: vi.fn() });
      expect(playerDelay(450)).toBe(450);
      frame.gameLoop_();
      expect(frame.advance).toHaveBeenCalledTimes(1);
      window.__SR_MANUAL_CLOCK__ = true;
      expect(playerDelay(450)).toBe(0);
      frame.gameLoop_();
      expect(frame.advance).toHaveBeenCalledTimes(1);
      expect(frame.draw).toHaveBeenCalledTimes(2);
      expect(schedule).toHaveBeenCalledTimes(2);
    });

    it('executes all 8400 updates in a 140 s observation even if scenario time is paused', async () => {
      const sim = stubSim();
      SimClock.pause('quiz');
      await burstAdvance(140000);
      expect(SimClock.runSteps()).toBe(8400);
      expect(sim.update).toHaveBeenCalledTimes(8400);
      expect(SimClock.scenarioElapsedMs()).toBe(0);
    });

    it('advances the requested sim time and reports it', async () => {
      stubSim();
      const advanced = await burstAdvance(2000);
      expect(advanced).toBeGreaterThanOrEqual(2000);
      // Within one fixed step of the target, not a whole 20-frame chunk past it
      expect(advanced).toBeLessThan(2000 + FIXED_STEP_MS * 2);
    });

    it('stops within one step of the target at 5x speed', async () => {
      stubSim();
      SimClock.setSpeed(5);
      const advanced = await burstAdvance(1000);
      expect(advanced).toBeGreaterThanOrEqual(1000);
      expect(advanced).toBeLessThan(1000 + FIXED_STEP_MS * 2);
    });

    it('does not charge time skips or deferred worker steps to a hold', async () => {
      const sim = stubSim();
      sim.scheduler_.canStep.mockImplementationOnce(() => {
        SimClock.advanceRun(60000);
        return false;
      });
      expect(await burstAdvance(100)).toBeCloseTo(100);
      expect(SimClock.runSteps()).toBe(6);
      expect(SimClock.runMs()).toBeCloseTo(60100);
    });

    it('forces a DOM sync after advancing, and not when nothing advanced', async () => {
      const sim = stubSim();
      await burstAdvance(1000);
      expect(sim.sync).toHaveBeenCalledTimes(1);
      sim.sync.mockClear();
      SimClock.pause('menu');
      await burstAdvance(1000);
      expect(sim.sync).not.toHaveBeenCalled();
    });

    it('returns early without spinning when the sim cannot step', async () => {
      const sim = stubSim();
      SimClock.pause('menu');
      expect(await burstAdvance(5000)).toBe(0);
      expect(sim.advance).not.toHaveBeenCalled();
    });

    it('returns 0 for no time or no simulation', async () => {
      expect(await burstAdvance(0)).toBe(0);
      vi.spyOn(SimulationManager, 'hasInstance').mockReturnValue(false);
      expect(await burstAdvance(1000)).toBe(0);
    });
  });
});
