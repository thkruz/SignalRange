import type { Milliseconds } from 'ootk';
import { vi } from 'vitest';
import { CommandingManager } from '../../src/commanding/commanding-manager';
import { EventBus } from '../../src/events/event-bus';
import { Events, QuizCompletedData, QuizPassedData } from '../../src/events/events';
import { DecisionManager } from '../../src/modal/decision-manager';
import { CountdownHold } from '../../src/objectives/countdown-hold';
import { Objective, ObjectiveState } from '../../src/objectives/objective-types';
import { ObjectivesManager } from '../../src/objectives/objectives-manager';
import { OpsLogManager } from '../../src/ops-log/ops-log-manager';
import { TabbedCanvas } from '../../src/pages/mission-control/tabbed-canvas';
import { resetMissionClock } from '../../src/simulation/mission-clock';
import { SimClock } from '../../src/simulation/sim-clock';
import { advanceSimTime } from '../helpers/sim-time';

// Mock equipment state factories
const createMockAntennaState = (overrides = {}) => ({
  isPowered: true,
  isLocked: false,
  azimuth: 180,
  elevation: 45,
  beaconFrequencyHz: 3700e6,
  trackingMode: 'manual' as const,
  isBeaconLocked: false,
  isHeaterEnabled: false,
  ...overrides,
});

const createMockGpsdoState = (overrides = {}) => ({
  isPowered: true,
  isLocked: false,
  warmupTimeRemaining: 0,
  temperature: 70,
  gnssSignalPresent: true,
  satelliteCount: 6,
  frequencyAccuracy: 3,
  allanDeviation: 3,
  phaseNoise: -130,
  isInHoldover: false,
  ...overrides,
});

const createMockBucState = (overrides = {}) => ({
  isPowered: true,
  isExtRefLocked: false,
  frequencyError: 0,
  isMuted: true,
  currentDraw: 3.5,
  outputPower: 30,
  saturationPower: 40,
  ...overrides,
});

const createMockLnbState = (overrides = {}) => ({
  isPowered: true,
  isExtRefLocked: false,
  frequencyError: 0,
  loFrequency: 5150e6,
  gain: 55,
  noiseTemperature: 80,
  temperature: 35,
  ...overrides,
});

const createMockHpaState = (overrides = {}) => ({
  isPowered: true,
  isHpaEnabled: false,
  backOff: 3,
  isOverdriven: false,
  outputPower: 50,
  ...overrides,
});

const createMockFilterState = (overrides = {}) => ({
  isPowered: true,
  bandwidthIndex: 6,
  ...overrides,
});

const createMockNotchFilterState = (overrides = {}) => ({
  isPowered: true,
  notches: [
    { enabled: false, centerFrequency: 70, bandwidth: 2, depth: 30 },
    { enabled: false, centerFrequency: 70, bandwidth: 2, depth: 30 },
    { enabled: false, centerFrequency: 70, bandwidth: 2, depth: 30 },
  ],
  ...overrides,
});

const createMockSpectrumAnalyzerState = (overrides = {}) => ({
  centerFrequency: 70e6,
  span: 40e6,
  rbw: 100e3,
  referenceLevel: -20,
  minAmplitude: -80,
  maxAmplitude: -20,
  ...overrides,
});

const createMockReceiverModemState = (overrides = {}) => ({
  modemNumber: 1,
  isPowered: true,
  frequency: 70,
  bandwidth: 36,
  modulation: 'QPSK',
  fec: '1/2',
  ...overrides,
});

const createMockTransmitterModemState = (overrides = {}) => ({
  modem_number: 1,
  isPowered: true,
  isTransmitting: false,
  ifSignal: {
    frequency: 70e6,
    power: -10,
    bandwidth: 36e6,
    modulation: 'QPSK',
    fec: '1/2',
  },
  ...overrides,
});

// Create mock equipment instances
let mockAntennaState = createMockAntennaState();
let mockGpsdoState = createMockGpsdoState();
let mockBucState = createMockBucState();
let mockLnbState = createMockLnbState();
let mockHpaState = createMockHpaState();
let mockFilterState = createMockFilterState();
let mockNotchFilterState = createMockNotchFilterState();
let mockSpectrumAnalyzerState = createMockSpectrumAnalyzerState();
let mockReceiverModemState = createMockReceiverModemState();
let mockTransmitterModemState = createMockTransmitterModemState();
let mockInputSignals: Array<{ signalId: string; power: number; frequency?: number; bandwidth?: number }> = [];
let mockReceiverHasLock = false;
let mockReceiverSnr: number | null = null;

const createMockGroundStation = () => ({
  state: { id: 'gs-1' },
  antennas: [
    {
      state: mockAntennaState,
    },
  ],
  rfFrontEnds: [
    {
      gpsdoModule: { state: mockGpsdoState, get10MhzOutput: () => ({ isPresent: true, isWarmedUp: true }) },
      bucModule: { state: mockBucState },
      lnbModule: {
        state: mockLnbState,
        isThermallyStable: () => mockLnbState.isPowered && mockLnbState.temperature >= 30,
        secondsSincePowerOn: 600,
      },
      hpaModule: { state: mockHpaState },
      filterModule: { state: mockFilterState },
      notchFilterModule: { state: mockNotchFilterState },
      couplerModule: {
        signalPathManager: {
          getTotalGainTo: vi.fn(() => 0),
        },
      },
    },
  ],
  spectrumAnalyzers: [
    {
      state: mockSpectrumAnalyzerState,
      getInputSignals: vi.fn(() => mockInputSignals),
      rfFrontEnd_: {
        couplerModule: {
          signalPathManager: {
            getTotalGainTo: vi.fn(() => 0),
          },
        },
      },
    },
  ],
  receivers: [
    {
      state: {
        activeModem: 1,
        modems: [mockReceiverModemState],
      },
      getSignalsInBandwidth: vi.fn(() => ({ hasLock: mockReceiverHasLock })),
      getSnrForModem: vi.fn(() => mockReceiverSnr),
    },
  ],
  transmitters: [
    {
      state: {
        activeModem: 1,
        modems: [mockTransmitterModemState],
      },
    },
  ],
});

// Mock dependencies
vi.mock('../../src/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: vi.fn(() => ({
      groundStations: [createMockGroundStation()],
      getSatByNoradId: vi.fn((id: number) => {
        if (id === 12345) {
          return { az: 180, el: 45 };
        }
        return null;
      }),
      satellites: [],
    })),
  },
}));

vi.mock('../../src/modal/quiz-manager', () => ({
  QuizManager: {
    getInstance: vi.fn(() => ({
      hasQuiz: vi.fn(() => false),
      isQuizComplete: vi.fn(() => false),
      registerQuiz: vi.fn(),
    })),
  },
}));

let mockTrafficOwner: string | null = null;

vi.mock('../../src/traffic/traffic-control-manager', () => ({
  TrafficControlManager: {
    getInstance: vi.fn(() => ({
      getOwner: vi.fn(() => mockTrafficOwner),
    })),
  },
}));

// Helper to reset all mock states
const resetMockStates = () => {
  mockAntennaState = createMockAntennaState();
  mockGpsdoState = createMockGpsdoState();
  mockBucState = createMockBucState();
  mockLnbState = createMockLnbState();
  mockHpaState = createMockHpaState();
  mockFilterState = createMockFilterState();
  mockNotchFilterState = createMockNotchFilterState();
  mockSpectrumAnalyzerState = createMockSpectrumAnalyzerState();
  mockReceiverModemState = createMockReceiverModemState();
  mockTransmitterModemState = createMockTransmitterModemState();
  mockInputSignals = [];
  mockReceiverHasLock = false;
  mockReceiverSnr = null;
  mockTrafficOwner = null;
};

describe('ObjectivesManager', () => {
  let eventBus: EventBus;

  beforeEach(() => {
    vi.useFakeTimers();
    EventBus.destroy();
    ObjectivesManager.destroy();
    resetMissionClock();
    eventBus = EventBus.getInstance();
    resetMockStates();
  });

  afterEach(() => {
    ObjectivesManager.destroy();
    EventBus.destroy();
    resetMissionClock();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  /**
   * Evaluator tests stage the target state before the objective activates.
   * That is exactly what requiresChange (Phase 27 B1) refuses to count, so
   * the helper opts their conditions out; the B1 suite below builds its
   * objectives without the helper to test the default.
   */
  const createTestObjective = (overrides: Partial<Objective> = {}): Objective => {
    const objective: Objective = {
      id: 'test-objective-1',
      title: 'Test Objective',
      description: 'A test objective',
      groundStation: 'gs-1',
      conditions: [
        {
          type: 'mission-brief-opened',
          description: 'Open mission brief',
          mustMaintain: false,
        },
      ],
      ...overrides,
    };

    return { ...objective, conditions: objective.conditions.map((c) => ({ requiresChange: false, ...c })) };
  };

  describe('Singleton Pattern', () => {
    it('should create singleton instance with initialize()', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives);

      expect(manager).toBeDefined();
      expect(ObjectivesManager.getInstance()).toBe(manager);
    });

    it('should throw error when getInstance() called before initialize()', () => {
      expect(() => ObjectivesManager.getInstance()).toThrow('ObjectivesManager not initialized. Call initialize() first.');
    });

    it('should warn and destroy previous instance on re-initialize', () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation();

      const objectives1 = [createTestObjective({ id: 'obj-1' })];
      const manager1 = ObjectivesManager.initialize(objectives1);

      const objectives2 = [createTestObjective({ id: 'obj-2' })];
      const manager2 = ObjectivesManager.initialize(objectives2);

      expect(consoleSpy).toHaveBeenCalledWith('ObjectivesManager already initialized. Destroying previous instance.');
      expect(manager1).not.toBe(manager2);

      consoleSpy.mockRestore();
    });
  });

  describe('Initialization', () => {
    it('should initialize objectives with correct initial state', () => {
      const objectives = [createTestObjective({ id: 'obj-1' }), createTestObjective({ id: 'obj-2', prerequisiteObjectiveIds: ['obj-1'] })];

      const manager = ObjectivesManager.initialize(objectives);
      const states = manager.getObjectiveStates();

      expect(states).toHaveLength(2);

      // First objective should be active (no prerequisites)
      expect(states[0].isActive).toBe(true);
      expect(states[0].isCompleted).toBe(false);

      // Second objective should be inactive (has prerequisites)
      expect(states[1].isActive).toBe(false);
      expect(states[1].isCompleted).toBe(false);
    });

    it('should initialize scenario timer when provided', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives, 300);

      expect(manager.hasScenarioTimer()).toBe(true);
      expect(manager.getScenarioTimeRemaining()).toBe(300);
    });

    it('should not initialize scenario timer when not provided', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives);

      expect(manager.hasScenarioTimer()).toBe(false);
    });
  });

  describe('Objective State Retrieval', () => {
    it('should get objective state by ID', () => {
      const objectives = [createTestObjective({ id: 'obj-1' }), createTestObjective({ id: 'obj-2' })];

      const manager = ObjectivesManager.initialize(objectives);
      const state = manager.getObjectiveState('obj-1');

      expect(state).toBeDefined();
      expect(state?.objective.id).toBe('obj-1');
    });

    it('should return undefined for non-existent objective', () => {
      const objectives = [createTestObjective({ id: 'obj-1' })];
      const manager = ObjectivesManager.initialize(objectives);

      const state = manager.getObjectiveState('non-existent');

      expect(state).toBeUndefined();
    });
  });

  describe('Timer Functionality', () => {
    it('should format time remaining correctly', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives);

      expect(manager.formatTimeRemaining(125)).toBe('2:05');
      expect(manager.formatTimeRemaining(60)).toBe('1:00');
      expect(manager.formatTimeRemaining(59)).toBe('0:59');
      expect(manager.formatTimeRemaining(0)).toBe('0:00');
    });

    it('should countdown scenario timer', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives, 60);

      expect(manager.getScenarioTimeRemaining()).toBe(60);

      // Advance time by 1 second (timer interval)
      advanceSimTime(1000, { emitUpdate: true });

      expect(manager.getScenarioTimeRemaining()).toBe(59);
    });

    it('should stop all timers when objective fails', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 5,
          timerStartTrigger: 'on-scenario-load',
          timeoutFails: true,
        }),
      ];

      const failedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_FAILED, failedCallback);

      ObjectivesManager.initialize(objectives, 60);

      // Advance timer past the objective timeout
      advanceSimTime(6000, { emitUpdate: true });

      expect(failedCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          objectiveId: 'timed-obj',
          reason: 'timeout',
        })
      );
    });

    it('should emit SCENARIO_TIME_EXPIRED when scenario timer reaches zero', () => {
      const objectives = [createTestObjective()];
      const expiredCallback = vi.fn();
      eventBus.on(Events.SCENARIO_TIME_EXPIRED, expiredCallback);

      ObjectivesManager.initialize(objectives, 3);

      // Advance time past the scenario timeout
      advanceSimTime(4000, { emitUpdate: true });

      expect(expiredCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          timeLimit: 3,
        })
      );
    });
  });

  describe('Elapsed Time Calculation', () => {
    it('should calculate elapsed time from countdown timer', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives, 300);

      advanceSimTime(10000, { emitUpdate: true }); // 10 seconds

      expect(manager.getElapsedTime()).toBe(10);
    });

    it('should calculate elapsed time from start time when no timer', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives);

      advanceSimTime(15000);

      expect(manager.getElapsedTime()).toBe(15);
    });

    it('should count skipped time as elapsed time', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives);

      // Skipped time is time on shift: the operator chose to spend it.
      SimClock.skip(120_000);

      expect(manager.getElapsedTime()).toBe(120);
    });
  });

  describe('applyTimeSkip', () => {
    it('should advance the scenario countdown timer', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives, 300);

      manager.applyTimeSkip(60_000);

      expect(manager.getScenarioTimeRemaining()).toBe(240);
    });

    it('should expire the scenario timer when the skip runs past it', () => {
      const objectives = [createTestObjective()];
      const expiredCallback = vi.fn();
      eventBus.on(Events.SCENARIO_TIME_EXPIRED, expiredCallback);

      const manager = ObjectivesManager.initialize(objectives, 60);

      manager.applyTimeSkip(120_000);

      expect(manager.getScenarioTimeRemaining()).toBe(0);
      expect(expiredCallback).toHaveBeenCalled();
    });

    it('should fail a timed objective the skip runs past', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 30,
          timerStartTrigger: 'on-scenario-load',
          timeoutFails: true,
        }),
      ];
      const failedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_FAILED, failedCallback);

      const manager = ObjectivesManager.initialize(objectives);

      manager.applyTimeSkip(45_000);

      expect(failedCallback).toHaveBeenCalledWith(expect.objectContaining({ objectiveId: 'timed-obj', reason: 'timeout' }));
    });

    it('should not charge an objective skip against the scenario limit', () => {
      const objectives = [createTestObjective({ id: 'wait-obj' })];
      const expiredCallback = vi.fn();
      eventBus.on(Events.SCENARIO_TIME_EXPIRED, expiredCallback);

      const manager = ObjectivesManager.initialize(objectives, 300);

      manager.applyTimeSkip(40 * 60_000, 'wait-obj');

      expect(manager.getScenarioTimeRemaining()).toBe(300);
      expect(expiredCallback).not.toHaveBeenCalled();
    });

    it('should ignore non-positive deltas', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives, 300);

      manager.applyTimeSkip(0);
      manager.applyTimeSkip(-5000);

      expect(manager.getScenarioTimeRemaining()).toBe(300);
    });

    it('window.advanceClock skips the clock and burns running countdowns, as waiting would', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 120,
          timerStartTrigger: 'on-scenario-load',
          timeoutFails: true,
        }),
      ];
      const failedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_FAILED, failedCallback);
      ObjectivesManager.initialize(objectives);
      const before = SimClock.scenarioElapsedMs();

      (window as unknown as { advanceClock: (ms: number) => void }).advanceClock(4_000_000);

      expect(SimClock.scenarioElapsedMs() - before).toBe(4_000_000);
      expect(failedCallback).toHaveBeenCalledWith(expect.objectContaining({ objectiveId: 'timed-obj', reason: 'timeout' }));
    });

    it('should report a running objective timer so a skip can be blocked', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 30,
          timerStartTrigger: 'on-scenario-load',
        }),
      ];
      const manager = ObjectivesManager.initialize(objectives);

      expect(manager.hasRunningObjectiveTimer()).toBe(true);

      manager.stopAllTimers();

      expect(manager.hasRunningObjectiveTimer()).toBe(false);
    });
  });

  describe('command window close', () => {
    const commandObjective = (id: string) =>
      createTestObjective({ id, conditions: [{ type: 'command-acknowledged', description: 'HK-DUMP ACK', mustMaintain: false, params: { commandId: 'HK-DUMP' } }] });

    const stubCommanding = (link: { closed: boolean; acked: boolean }) => {
      vi.spyOn(CommandingManager, 'isInitialized').mockReturnValue(true);
      vi.spyOn(CommandingManager, 'getInstance').mockReturnValue({
        hasWindowClosed: () => link.closed,
        isCommandAcknowledged: () => link.acked,
      } as unknown as CommandingManager);
    };

    afterEach(() => vi.restoreAllMocks());

    it('fails a live objective still waiting on a command once the window closes', () => {
      const link = { closed: false, acked: false };
      stubCommanding(link);
      const failedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_FAILED, failedCallback);
      ObjectivesManager.initialize([commandObjective('first-command')]);

      eventBus.emit(Events.UPDATE, 16);
      expect(failedCallback).not.toHaveBeenCalled();

      link.closed = true;
      eventBus.emit(Events.UPDATE, 16);
      expect(failedCallback).toHaveBeenCalledWith(expect.objectContaining({ objectiveId: 'first-command', reason: 'window-closed' }));
    });

    it('leaves an objective whose command already ACKed, and objectives that are not live yet', () => {
      const link = { closed: true, acked: true };
      stubCommanding(link);
      const failedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_FAILED, failedCallback);
      ObjectivesManager.initialize([commandObjective('acked'), { ...commandObjective('later'), prerequisiteObjectiveIds: ['never'] }]);

      eventBus.emit(Events.UPDATE, 16);
      expect(failedCallback).not.toHaveBeenCalled();
    });
  });

  describe('Quiz Events Handling', () => {
    it('should pause timers on QUIZ_PASSED event', () => {
      const objectives = [createTestObjective({ id: 'quiz-obj' })];
      const manager = ObjectivesManager.initialize(objectives, 60);

      expect(manager.getScenarioTimeRemaining()).toBe(60);

      // Advance 5 seconds
      advanceSimTime(5000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBe(55);

      // Emit quiz passed event
      const quizPassedData: QuizPassedData = {
        objectiveId: 'quiz-obj',
        conditionIndex: 0,
        attempts: 1,
        pointsDeducted: 0,
      };
      eventBus.emit(Events.QUIZ_PASSED, quizPassedData);

      // Timer should be paused
      advanceSimTime(5000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBe(55); // No change

      expect(manager.isQuizPassed()).toBe(true);
      expect(manager.getPassedObjectiveId()).toBe('quiz-obj');
    });

    it('should resume timer on QUIZ_COMPLETED if scenario not complete', () => {
      const objectives = [createTestObjective({ id: 'quiz-obj' }), createTestObjective({ id: 'obj-2', prerequisiteObjectiveIds: ['quiz-obj'] })];
      const manager = ObjectivesManager.initialize(objectives, 60);

      // Emit quiz passed event to pause timer
      eventBus.emit(Events.QUIZ_PASSED, {
        objectiveId: 'quiz-obj',
        conditionIndex: 0,
        attempts: 1,
        pointsDeducted: 0,
      });

      advanceSimTime(5000, { emitUpdate: true });
      const timeAfterPause = manager.getScenarioTimeRemaining();

      // Emit quiz completed event
      const quizCompletedData: QuizCompletedData = {
        objectiveId: 'quiz-obj',
        conditionIndex: 0,
        totalAttempts: 1,
        totalPointsDeducted: 0,
      };
      eventBus.emit(Events.QUIZ_COMPLETED, quizCompletedData);

      expect(manager.isQuizPassed()).toBe(false);

      // Timer should resume
      advanceSimTime(3000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBeLessThan(timeAfterPause);
    });
  });

  describe('Opened Box Tracking', () => {
    it('should register opened boxes', () => {
      ObjectivesManager.registerOpenedBox('mission-brief-1');

      expect(ObjectivesManager.isBoxOpened('mission-brief-1')).toBe(true);
      expect(ObjectivesManager.isBoxOpened('mission-brief-2')).toBe(false);
    });

    it('should check if any box is opened when no ID provided', () => {
      expect(ObjectivesManager.isBoxOpened()).toBe(false);

      ObjectivesManager.registerOpenedBox('mission-brief-1');

      expect(ObjectivesManager.isBoxOpened()).toBe(true);
    });

    it('should clear opened boxes on destroy', () => {
      const objectives = [createTestObjective()];
      ObjectivesManager.initialize(objectives);

      ObjectivesManager.registerOpenedBox('mission-brief-1');
      expect(ObjectivesManager.isBoxOpened('mission-brief-1')).toBe(true);

      ObjectivesManager.destroy();

      expect(ObjectivesManager.isBoxOpened('mission-brief-1')).toBe(false);
    });
  });

  describe('Ground Station Selection Tracking', () => {
    it('should track selected ground station via ASSET_SELECTED event', () => {
      const objectives = [createTestObjective()];
      ObjectivesManager.initialize(objectives);

      eventBus.emit(Events.ASSET_SELECTED, {
        type: 'ground-station',
        id: 'gs-1',
      });

      expect(ObjectivesManager.getSelectedGroundStationId()).toBe('gs-1');
    });

    it('should clear selected ground station when non-ground-station selected', () => {
      const objectives = [createTestObjective()];
      ObjectivesManager.initialize(objectives);

      eventBus.emit(Events.ASSET_SELECTED, {
        type: 'ground-station',
        id: 'gs-1',
      });

      eventBus.emit(Events.ASSET_SELECTED, {
        type: 'satellite',
        id: 'sat-1',
      });

      expect(ObjectivesManager.getSelectedGroundStationId()).toBeNull();
    });
  });

  describe('State Restoration', () => {
    it('should restore objective states from checkpoint', () => {
      const objectives = [createTestObjective({ id: 'obj-1' }), createTestObjective({ id: 'obj-2', prerequisiteObjectiveIds: ['obj-1'] })];

      const manager = ObjectivesManager.initialize(objectives, 300);

      const savedStates: ObjectiveState[] = [
        {
          objective: objectives[0],
          isActive: true,
          activatedAt: Date.now() - 10000,
          isCompleted: true,
          completedAt: Date.now() - 5000,
          conditionStates: [
            {
              condition: objectives[0].conditions[0],
              isSatisfied: true,
              satisfiedAt: Date.now() - 5000,
              maintainedDuration: 0,
              isMaintenanceComplete: true,
            },
          ],
          isFailed: false,
          isTimerRunning: false,
        },
      ];

      manager.restoreState(savedStates, 250);

      const states = manager.getObjectiveStates();

      // First objective should be restored as completed
      expect(states[0].isCompleted).toBe(true);

      // Scenario timer should be restored
      expect(manager.getScenarioTimeRemaining()).toBe(250);
    });

    it('should handle empty saved states gracefully', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives);

      expect(() => manager.restoreState([], undefined)).not.toThrow();
    });

    it('treats an objective as fresh when the saved condition count no longer matches', () => {
      // Phase 16 re-authors nats-eu objectives in place. Condition states restore
      // by index, so a stale save must not tick the wrong rows.
      const objectives = [createTestObjective({ id: 'obj-1' })];
      const manager = ObjectivesManager.initialize(objectives);

      const staleObjective = { ...objectives[0], conditions: [...objectives[0].conditions, ...objectives[0].conditions] };
      const savedStates: ObjectiveState[] = [
        {
          objective: staleObjective,
          isActive: true,
          activatedAt: Date.now() - 10000,
          isCompleted: true,
          completedAt: Date.now() - 5000,
          conditionStates: staleObjective.conditions.map((condition) => ({
            condition,
            isSatisfied: true,
            satisfiedAt: Date.now() - 5000,
            maintainedDuration: 0,
            isMaintenanceComplete: true,
          })),
          isFailed: false,
          isTimerRunning: false,
        },
      ];

      manager.restoreState(savedStates, undefined);

      const state = manager.getObjectiveStates()[0];
      expect(state.isCompleted).toBe(false);
      expect(state.conditionStates[0].isSatisfied).toBe(false);
    });

    it('ignores saved objectives that no longer exist in the scenario', () => {
      const objectives = [createTestObjective({ id: 'obj-1' })];
      const manager = ObjectivesManager.initialize(objectives);
      const removed = createTestObjective({ id: 'obj-removed' });

      const savedStates: ObjectiveState[] = [
        {
          objective: removed,
          isActive: true,
          isCompleted: true,
          conditionStates: [{ condition: removed.conditions[0], isSatisfied: true, maintainedDuration: 0, isMaintenanceComplete: true }],
          isFailed: false,
          isTimerRunning: false,
        },
      ];

      expect(() => manager.restoreState(savedStates, undefined)).not.toThrow();
      expect(manager.getObjectiveStates()).toHaveLength(1);
      expect(manager.getObjectiveStates()[0].isCompleted).toBe(false);
    });
  });

  describe('HTML Checklist Generation', () => {
    it('should generate HTML checklist with correct structure', () => {
      const objectives = [createTestObjective({ id: 'obj-1', title: 'First Objective' })];

      const manager = ObjectivesManager.initialize(objectives);
      const html = manager.generateHtmlChecklist();

      expect(html).toContain('objectives-checklist');
      expect(html).toContain('First Objective');
      expect(html).toContain('objective-item');
      expect(html).toContain('In Progress');
    });

    it('should mark completed objectives correctly', () => {
      const objectives = [createTestObjective({ id: 'obj-1' })];
      const manager = ObjectivesManager.initialize(objectives);

      const states = manager.getObjectiveStates();
      states[0].isCompleted = true;

      const html = manager.generateHtmlChecklist();

      expect(html).toContain('completed');
      expect(html).toContain('Completed');
    });

    it('badges optional objectives and leaves required ones unmarked', () => {
      const objectives = [createTestObjective({ id: 'req-1', title: 'Required Work' }), createTestObjective({ id: 'opt-1', title: 'Stretch Work', isOptional: true })];
      const manager = ObjectivesManager.initialize(objectives);

      const html = manager.generateHtmlChecklist();
      const rows = html.split('<li class="objective-item').slice(1);

      expect(rows).toHaveLength(2);
      expect(rows[0]).not.toContain('objective-optional');
      expect(rows[1]).toContain('objective-optional');
      expect(rows[1]).toContain('Optional');
    });
  });

  describe('areAllObjectivesCompleted', () => {
    it('should return false when objectives remain incomplete', () => {
      const objectives = [createTestObjective({ id: 'obj-1' }), createTestObjective({ id: 'obj-2' })];

      const manager = ObjectivesManager.initialize(objectives);

      expect(manager.areAllObjectivesCompleted()).toBe(false);
    });

    it('should return true when all objectives completed', () => {
      const objectives = [createTestObjective({ id: 'obj-1' })];
      const manager = ObjectivesManager.initialize(objectives);

      const states = manager.getObjectiveStates();
      states[0].isCompleted = true;

      expect(manager.areAllObjectivesCompleted()).toBe(true);
    });

    it('should return true when only required objectives are complete and an optional one is not', () => {
      const objectives = [createTestObjective({ id: 'req-1' }), createTestObjective({ id: 'req-2' }), createTestObjective({ id: 'opt-1', isOptional: true })];
      const manager = ObjectivesManager.initialize(objectives);

      const states = manager.getObjectiveStates();
      states.find((s) => s.objective.id === 'req-1')!.isCompleted = true;
      states.find((s) => s.objective.id === 'req-2')!.isCompleted = true;

      expect(manager.areAllObjectivesCompleted()).toBe(true);
    });

    it('should return false when a required objective is incomplete even if the optional one is done', () => {
      const objectives = [createTestObjective({ id: 'req-1' }), createTestObjective({ id: 'opt-1', isOptional: true })];
      const manager = ObjectivesManager.initialize(objectives);

      const states = manager.getObjectiveStates();
      states.find((s) => s.objective.id === 'opt-1')!.isCompleted = true;

      expect(manager.areAllObjectivesCompleted()).toBe(false);
    });

    it('should fall back to requiring every objective when all of them are optional', () => {
      const objectives = [createTestObjective({ id: 'opt-1', isOptional: true }), createTestObjective({ id: 'opt-2', isOptional: true })];
      const manager = ObjectivesManager.initialize(objectives);

      expect(manager.areAllObjectivesCompleted()).toBe(false);

      const states = manager.getObjectiveStates();
      states[0].isCompleted = true;
      states[1].isCompleted = true;

      expect(manager.areAllObjectivesCompleted()).toBe(true);
    });
  });

  describe('Collapse State Sync', () => {
    it('should sync collapsed states from DOM', () => {
      const objectives = [createTestObjective({ id: 'obj-1' }), createTestObjective({ id: 'obj-2' })];

      const manager = ObjectivesManager.initialize(objectives);

      // Create mock DOM
      document.body.innerHTML = `
        <div class="objectives-checklist">
          <div class="objective-item collapsed"></div>
          <div class="objective-item"></div>
        </div>
      `;

      manager.syncCollapsedStatesFromDOM();

      // Generate HTML and verify collapsed state is preserved
      const html = manager.generateHtmlChecklist();
      expect(html).toBeDefined();
    });
  });

  describe('Static Utility Methods', () => {
    it('isScenarioLocked should return false when no instance exists', () => {
      expect(ObjectivesManager.isScenarioLocked()).toBe(false);
    });

    it('isScenarioLocked should return true when freezing objective is incomplete', () => {
      const objectives = [
        createTestObjective({
          id: 'freeze-obj',
          freezesScenarioTimer: true,
        }),
      ];

      ObjectivesManager.initialize(objectives);

      expect(ObjectivesManager.isScenarioLocked()).toBe(true);
    });

    it('isScenarioLocked should return false when freezing objective is complete', () => {
      const objectives = [
        createTestObjective({
          id: 'freeze-obj',
          freezesScenarioTimer: true,
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);
      const states = manager.getObjectiveStates();
      states[0].isCompleted = true;

      expect(ObjectivesManager.isScenarioLocked()).toBe(false);
    });

    it('hasLoadedObjectives should return false when no instance exists', () => {
      expect(ObjectivesManager.hasLoadedObjectives()).toBe(false);
    });

    it('hasLoadedObjectives should return false when initialized with empty array', () => {
      ObjectivesManager.initialize([]);
      expect(ObjectivesManager.hasLoadedObjectives()).toBe(false);
    });

    it('hasLoadedObjectives should return true when objectives are loaded', () => {
      const objectives = [createTestObjective()];
      ObjectivesManager.initialize(objectives);
      expect(ObjectivesManager.hasLoadedObjectives()).toBe(true);
    });
  });

  describe('Objective Timer Functionality', () => {
    it('getObjectiveTimeRemaining should return null for objective without timer', () => {
      const objectives = [createTestObjective({ id: 'no-timer' })];
      const manager = ObjectivesManager.initialize(objectives);

      expect(manager.getObjectiveTimeRemaining('no-timer')).toBeNull();
    });

    it('getObjectiveTimeRemaining should return time for objective with timer', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 120,
          timerStartTrigger: 'on-scenario-load',
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      expect(manager.getObjectiveTimeRemaining('timed-obj')).toBe(120);
    });

    it('getObjectiveTimeRemaining should return null for non-existent objective', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives);

      expect(manager.getObjectiveTimeRemaining('non-existent')).toBeNull();
    });

    it('should start timer on-scenario-load when specified', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 60,
          timerStartTrigger: 'on-scenario-load',
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);
      const state = manager.getObjectiveState('timed-obj');

      expect(state?.isTimerRunning).toBe(true);
    });

    it('should start timer on-activate for active objective without on-scenario-load', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 60,
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);
      const state = manager.getObjectiveState('timed-obj');

      // Default timerStartTrigger is 'on-activate', and objective is active
      expect(state?.isTimerRunning).toBe(true);
    });

    it('should not start timer on-activate for inactive objective', () => {
      const objectives = [
        createTestObjective({ id: 'prereq' }),
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 60,
          prerequisiteObjectiveIds: ['prereq'],
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);
      const state = manager.getObjectiveState('timed-obj');

      expect(state?.isTimerRunning).toBe(false);
    });

    it('should decrement objective timer each second', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          timeLimitSeconds: 60,
          timerStartTrigger: 'on-scenario-load',
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      advanceSimTime(5000, { emitUpdate: true });

      expect(manager.getObjectiveTimeRemaining('timed-obj')).toBe(55);
    });
  });

  describe('Freezes Scenario Timer Behavior', () => {
    it('should not start scenario timer when freezing objective exists', () => {
      const objectives = [
        createTestObjective({
          id: 'freeze-obj',
          freezesScenarioTimer: true,
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives, 300);

      // Timer should not countdown
      advanceSimTime(5000, { emitUpdate: true });

      expect(manager.getScenarioTimeRemaining()).toBe(300);
    });

    it('should emit SCENARIO_UNLOCKED when freezing objective completes', () => {
      const objectives = [
        createTestObjective({
          id: 'freeze-obj',
          freezesScenarioTimer: true,
        }),
      ];

      const unlockedCallback = vi.fn();
      eventBus.on(Events.SCENARIO_UNLOCKED, unlockedCallback);

      const manager = ObjectivesManager.initialize(objectives, 300);

      // Complete the freezing objective by satisfying conditions
      ObjectivesManager.registerOpenedBox('mission-brief-1');

      // Trigger update
      eventBus.emit(Events.UPDATE, 16);

      expect(unlockedCallback).toHaveBeenCalled();
    });
  });

  describe('Time Penalty Application', () => {
    it('should apply time penalty when objective completed after threshold', () => {
      const objectives = [
        createTestObjective({
          id: 'penalty-obj',
          timePenalty: {
            elapsedTimeThreshold: 30,
            pointsDeducted: 10,
            message: 'Time penalty applied',
          },
        }),
      ];

      const penaltyCallback = vi.fn();
      eventBus.on(Events.TIME_PENALTY_APPLIED, penaltyCallback);

      ObjectivesManager.initialize(objectives, 300);

      // Advance time past threshold
      advanceSimTime(35000, { emitUpdate: true });

      // Complete the objective
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(penaltyCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          objectiveId: 'penalty-obj',
          pointsDeducted: 10,
          message: 'Time penalty applied',
        })
      );
    });

    it('should not apply time penalty when objective completed before threshold', () => {
      const objectives = [
        createTestObjective({
          id: 'penalty-obj',
          timePenalty: {
            elapsedTimeThreshold: 30,
            pointsDeducted: 10,
          },
        }),
      ];

      const penaltyCallback = vi.fn();
      eventBus.on(Events.TIME_PENALTY_APPLIED, penaltyCallback);

      ObjectivesManager.initialize(objectives, 300);

      // Advance time but stay under threshold
      advanceSimTime(15000, { emitUpdate: true });

      // Complete the objective
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(penaltyCallback).not.toHaveBeenCalled();
    });
  });

  describe('Time Penalty since activation', () => {
    const build = () => [
      createTestObjective({
        id: 'late-obj',
        timeLimitSeconds: 1000,
        timerStartTrigger: 'on-activate',
        timePenalty: { elapsedTimeThreshold: 90, pointsDeducted: 5, sinceActivation: true },
      }),
    ];

    it('costs nothing for a prompt response long after the scenario started', () => {
      const penaltyCallback = vi.fn();
      eventBus.on(Events.TIME_PENALTY_APPLIED, penaltyCallback);
      ObjectivesManager.initialize(build(), 600);
      const manager = ObjectivesManager.getInstance();

      // Scenario elapsed is far past the 90 s threshold before the player responds
      advanceSimTime(120000, { emitUpdate: true });
      manager.getObjectiveState('late-obj')!.timeRemainingSeconds = 1000;
      advanceSimTime(10000, { emitUpdate: true });
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(manager.getObjectiveState('late-obj')?.isCompleted).toBe(true);
      expect(penaltyCallback).not.toHaveBeenCalled();
      expect(manager.getObjectiveState('late-obj')?.timePenaltyPoints ?? 0).toBe(0);
    });

    it('costs points when the response itself is slow', () => {
      const penaltyCallback = vi.fn();
      eventBus.on(Events.TIME_PENALTY_APPLIED, penaltyCallback);
      ObjectivesManager.initialize(build(), 600);
      const manager = ObjectivesManager.getInstance();

      manager.getObjectiveState('late-obj')!.timeRemainingSeconds = 500;
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(penaltyCallback).toHaveBeenCalledWith(expect.objectContaining({ objectiveId: 'late-obj', pointsDeducted: 5 }));
    });

    it('charges only the timeout penalty when the countdown ran out before the objective was finished', () => {
      const penaltyCallback = vi.fn();
      eventBus.on(Events.TIME_PENALTY_APPLIED, penaltyCallback);
      ObjectivesManager.initialize(
        [
          createTestObjective({
            id: 'late-obj',
            points: 20,
            timeLimitSeconds: 100,
            timerStartTrigger: 'on-activate',
            timePenalty: { elapsedTimeThreshold: 90, pointsDeducted: 5, sinceActivation: true },
          }),
        ],
        600
      );
      const manager = ObjectivesManager.getInstance();

      advanceSimTime(105000, { emitUpdate: true });
      expect(manager.getObjectiveState('late-obj')?.timedOut).toBe(true);

      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      const state = manager.getObjectiveState('late-obj')!;
      expect(state.isCompleted).toBe(true);
      expect(penaltyCallback).toHaveBeenCalledTimes(1);
      expect(state.timePenaltyPoints).toBe(10);
    });

    it('falls back to scenario-elapsed time when the objective has no countdown', () => {
      const penaltyCallback = vi.fn();
      eventBus.on(Events.TIME_PENALTY_APPLIED, penaltyCallback);
      ObjectivesManager.initialize([createTestObjective({ id: 'late-obj', timePenalty: { elapsedTimeThreshold: 90, pointsDeducted: 5, sinceActivation: true } })], 600);

      advanceSimTime(120000, { emitUpdate: true });
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(penaltyCallback).toHaveBeenCalledWith(expect.objectContaining({ objectiveId: 'late-obj', pointsDeducted: 5 }));
    });
  });

  describe('Condition Logic (AND/OR)', () => {
    it('should complete objective with AND logic when all conditions met', () => {
      const objectives = [
        createTestObjective({
          id: 'and-obj',
          conditionLogic: 'AND',
          conditions: [
            { type: 'mission-brief-opened', description: 'Condition 1', mustMaintain: false, params: { boxId: 'brief-1' } },
            { type: 'mission-brief-opened', description: 'Condition 2', mustMaintain: false, params: { boxId: 'brief-2' } },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      // Only satisfy first condition
      ObjectivesManager.registerOpenedBox('brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();

      // Satisfy second condition
      ObjectivesManager.registerOpenedBox('brief-2');
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should complete objective with OR logic when any condition met', () => {
      const objectives = [
        createTestObjective({
          id: 'or-obj',
          conditionLogic: 'OR',
          conditions: [
            { type: 'mission-brief-opened', description: 'Condition 1', mustMaintain: false, params: { boxId: 'brief-1' } },
            { type: 'mission-brief-opened', description: 'Condition 2', mustMaintain: false, params: { boxId: 'brief-2' } },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      // Only satisfy first condition
      ObjectivesManager.registerOpenedBox('brief-1');
      eventBus.emit(Events.UPDATE, 16);

      // Should complete with just one condition satisfied
      expect(completedCallback).toHaveBeenCalled();
    });

    it('should default to AND logic when conditionLogic not specified', () => {
      const objectives = [
        createTestObjective({
          id: 'default-obj',
          conditions: [
            { type: 'mission-brief-opened', description: 'Condition 1', mustMaintain: false, params: { boxId: 'brief-1' } },
            { type: 'mission-brief-opened', description: 'Condition 2', mustMaintain: false, params: { boxId: 'brief-2' } },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      // Only satisfy first condition
      ObjectivesManager.registerOpenedBox('brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });
  });

  describe('Maintenance Duration Tracking', () => {
    it('should track maintenance duration when condition must be maintained', () => {
      const objectives = [
        createTestObjective({
          id: 'maintain-obj',
          conditions: [
            {
              type: 'mission-brief-opened',
              description: 'Maintain for 3 seconds',
              mustMaintain: true,
              maintainDuration: 3,
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      ObjectivesManager.registerOpenedBox('mission-brief-1');

      // First update - condition becomes satisfied
      eventBus.emit(Events.UPDATE, 1000);
      expect(completedCallback).not.toHaveBeenCalled();

      // Second update - 2 seconds elapsed
      eventBus.emit(Events.UPDATE, 2000);
      expect(completedCallback).not.toHaveBeenCalled();

      // Third update - 3 seconds elapsed, should complete
      eventBus.emit(Events.UPDATE, 1000);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('should reset maintenance duration when condition becomes unsatisfied', () => {
      const objectives = [
        createTestObjective({
          id: 'maintain-obj',
          conditions: [
            {
              type: 'ground-station-selected',
              description: 'Maintain selection',
              mustMaintain: true,
              maintainDuration: 3,
              params: { groundStationId: 'gs-1' },
            },
          ],
        }),
      ];

      ObjectivesManager.initialize(objectives);

      // Select ground station
      eventBus.emit(Events.ASSET_SELECTED, { type: 'ground-station', id: 'gs-1' });

      // First update - condition becomes satisfied, duration starts at 0
      eventBus.emit(Events.UPDATE, 1000);

      // Second update - duration accumulates while condition remains satisfied
      eventBus.emit(Events.UPDATE, 1000);

      const manager = ObjectivesManager.getInstance();
      const state = manager.getObjectiveState('maintain-obj');
      const condState = state?.conditionStates[0];

      expect(condState?.maintainedDuration).toBeGreaterThan(0);

      // Deselect ground station
      eventBus.emit(Events.ASSET_SELECTED, { type: 'satellite', id: 'sat-1' });
      eventBus.emit(Events.UPDATE, 1000);

      expect(condState?.maintainedDuration).toBe(0);
      expect(condState?.isSatisfied).toBe(false);
    });
  });

  describe('Prerequisite Activation Flow', () => {
    it('should activate dependent objective when prerequisite completes', () => {
      const objectives = [
        createTestObjective({ id: 'prereq' }),
        createTestObjective({
          id: 'dependent',
          prerequisiteObjectiveIds: ['prereq'],
        }),
      ];

      const activatedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_ACTIVATED, activatedCallback);

      const manager = ObjectivesManager.initialize(objectives);

      // Verify dependent is initially inactive
      expect(manager.getObjectiveState('dependent')?.isActive).toBe(false);

      // Complete prerequisite
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(activatedCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          objectiveId: 'dependent',
        })
      );
      expect(manager.getObjectiveState('dependent')?.isActive).toBe(true);
    });

    it('should wait for all prerequisites before activation', () => {
      const objectives = [
        createTestObjective({ id: 'prereq-1', conditions: [{ type: 'mission-brief-opened', description: 'Open 1', mustMaintain: false, params: { boxId: 'brief-1' } }] }),
        createTestObjective({ id: 'prereq-2', conditions: [{ type: 'mission-brief-opened', description: 'Open 2', mustMaintain: false, params: { boxId: 'brief-2' } }] }),
        createTestObjective({
          id: 'dependent',
          prerequisiteObjectiveIds: ['prereq-1', 'prereq-2'],
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      // Complete first prerequisite
      ObjectivesManager.registerOpenedBox('brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(manager.getObjectiveState('dependent')?.isActive).toBe(false);

      // Complete second prerequisite
      ObjectivesManager.registerOpenedBox('brief-2');
      eventBus.emit(Events.UPDATE, 16);

      expect(manager.getObjectiveState('dependent')?.isActive).toBe(true);
    });

    it('should start timer for dependent objective when activated', () => {
      const objectives = [
        createTestObjective({ id: 'prereq' }),
        createTestObjective({
          id: 'dependent',
          prerequisiteObjectiveIds: ['prereq'],
          timeLimitSeconds: 60,
          // Use a condition that won't be immediately satisfied
          conditions: [
            {
              type: 'ground-station-selected',
              description: 'Select gs-1',
              mustMaintain: false,
              params: { groundStationId: 'gs-1' },
            },
          ],
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      // Dependent objective timer should not be running
      expect(manager.getObjectiveState('dependent')?.isTimerRunning).toBe(false);

      // Complete prerequisite
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      // Dependent objective timer should now be running
      expect(manager.getObjectiveState('dependent')?.isTimerRunning).toBe(true);
      expect(manager.getObjectiveState('dependent')?.timeRemainingSeconds).toBe(60);
    });
  });

  describe('Mission Brief Opened Condition', () => {
    it('should satisfy condition when specific boxId is opened', () => {
      const objectives = [
        createTestObjective({
          id: 'brief-obj',
          conditions: [
            {
              type: 'mission-brief-opened',
              description: 'Open specific brief',
              mustMaintain: false,
              params: { boxId: 'mission-brief-alpha' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      // Open wrong brief
      ObjectivesManager.registerOpenedBox('mission-brief-beta');
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).not.toHaveBeenCalled();

      // Open correct brief
      ObjectivesManager.registerOpenedBox('mission-brief-alpha');
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('should satisfy condition when any mission-brief box opened (no specific boxId)', () => {
      const objectives = [
        createTestObjective({
          id: 'any-brief-obj',
          conditions: [
            {
              type: 'mission-brief-opened',
              description: 'Open any mission brief',
              mustMaintain: false,
              // No params.boxId specified
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      // Open any mission-brief prefixed box
      ObjectivesManager.registerOpenedBox('mission-brief-xyz');
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should not satisfy condition when non-mission-brief box opened', () => {
      const objectives = [
        createTestObjective({
          id: 'any-brief-obj',
          conditions: [
            {
              type: 'mission-brief-opened',
              description: 'Open any mission brief',
              mustMaintain: false,
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      // Open non-mission-brief box
      ObjectivesManager.registerOpenedBox('other-document');
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });
  });

  describe('HTML Checklist Edge Cases', () => {
    it('should display failed state correctly', () => {
      const objectives = [
        createTestObjective({
          id: 'failed-obj',
          title: 'Failed Objective',
          timeLimitSeconds: 2,
          timerStartTrigger: 'on-scenario-load',
          timeoutFails: true,
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      // Let the objective timeout
      advanceSimTime(3000, { emitUpdate: true });

      const html = manager.generateHtmlChecklist();

      expect(html).toContain('failed');
      expect(html).toContain('Failed');
    });

    it('should display locked state for inactive objective', () => {
      const objectives = [
        createTestObjective({ id: 'prereq' }),
        createTestObjective({
          id: 'locked-obj',
          title: 'Locked Objective',
          prerequisiteObjectiveIds: ['prereq'],
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);
      const html = manager.generateHtmlChecklist();

      expect(html).toContain('locked');
      expect(html).toContain('Locked');
    });

    it('should display timer for running objective timer', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-obj',
          title: 'Timed Objective',
          timeLimitSeconds: 90,
          timerStartTrigger: 'on-scenario-load',
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);
      const html = manager.generateHtmlChecklist();

      expect(html).toContain('objective-timer');
      expect(html).toContain('1:30');
    });

    it('should display urgent class when timer is low', () => {
      const objectives = [
        createTestObjective({
          id: 'urgent-obj',
          title: 'Urgent Objective',
          timeLimitSeconds: 25,
          timerStartTrigger: 'on-scenario-load',
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);
      const html = manager.generateHtmlChecklist();

      expect(html).toContain('timer-urgent');
    });
  });

  describe('stopAllTimers Method', () => {
    it('should stop scenario timer', () => {
      const objectives = [createTestObjective()];
      const manager = ObjectivesManager.initialize(objectives, 60);

      advanceSimTime(5000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBe(55);

      manager.stopAllTimers();

      advanceSimTime(5000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBe(55); // No change
    });

    it('should stop all objective timers', () => {
      const objectives = [
        createTestObjective({
          id: 'timed-1',
          timeLimitSeconds: 60,
          timerStartTrigger: 'on-scenario-load',
        }),
        createTestObjective({
          id: 'timed-2',
          timeLimitSeconds: 120,
          timerStartTrigger: 'on-scenario-load',
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      advanceSimTime(5000, { emitUpdate: true });
      expect(manager.getObjectiveTimeRemaining('timed-1')).toBe(55);
      expect(manager.getObjectiveTimeRemaining('timed-2')).toBe(115);

      manager.stopAllTimers();

      advanceSimTime(5000, { emitUpdate: true });
      expect(manager.getObjectiveTimeRemaining('timed-1')).toBe(55);
      expect(manager.getObjectiveTimeRemaining('timed-2')).toBe(115);
    });
  });

  describe('Objectives All Completed Event', () => {
    it('should emit OBJECTIVES_ALL_COMPLETED when all objectives done', () => {
      const objectives = [createTestObjective({ id: 'obj-1' }), createTestObjective({ id: 'obj-2' })];

      const allCompletedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVES_ALL_COMPLETED, allCompletedCallback);

      ObjectivesManager.initialize(objectives);

      // Complete both objectives
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);
      eventBus.emit(Events.UPDATE, 16);

      expect(allCompletedCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          completedObjectives: expect.any(Array),
          totalTime: expect.any(Number),
        })
      );
    });

    it('should emit OBJECTIVES_ALL_COMPLETED and stop timers once required objectives are done, ignoring an optional one', () => {
      const objectives = [
        createTestObjective({ id: 'req-1' }),
        createTestObjective({ id: 'req-2' }),
        createTestObjective({
          id: 'opt-1',
          isOptional: true,
          conditions: [
            {
              type: 'mission-brief-opened',
              description: 'Open a box nobody opens',
              params: { boxId: 'never-opened' },
              mustMaintain: false,
            },
          ],
        }),
      ];

      const allCompletedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVES_ALL_COMPLETED, allCompletedCallback);

      const manager = ObjectivesManager.initialize(objectives, 300);
      advanceSimTime(10000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBe(290);

      // Complete only the two required objectives
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);
      eventBus.emit(Events.UPDATE, 16);

      expect(allCompletedCallback).toHaveBeenCalledTimes(1);
      expect(manager.getObjectiveState('opt-1')?.isCompleted).toBe(false);

      // Scenario timer is frozen even though the optional objective is still open
      advanceSimTime(10000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBe(290);
    });

    it('should stop all timers when all objectives complete', () => {
      const objectives = [createTestObjective({ id: 'obj-1' })];

      const manager = ObjectivesManager.initialize(objectives, 300);

      advanceSimTime(10000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBe(290);

      // Complete the objective
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      // Timer should be stopped
      advanceSimTime(10000, { emitUpdate: true });
      expect(manager.getScenarioTimeRemaining()).toBe(290);
    });
  });

  describe('Condition State Change Events', () => {
    it('should emit OBJECTIVE_CONDITION_CHANGED when condition becomes satisfied', () => {
      const objectives = [createTestObjective({ id: 'obj-1' })];

      const conditionChangedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_CONDITION_CHANGED, conditionChangedCallback);

      ObjectivesManager.initialize(objectives);

      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(conditionChangedCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          objectiveId: 'obj-1',
          conditionIndex: 0,
          isSatisfied: true,
        })
      );
    });

    it('should emit OBJECTIVE_CONDITION_CHANGED when condition becomes unsatisfied', () => {
      const objectives = [
        createTestObjective({
          id: 'obj-1',
          conditionLogic: 'AND',
          conditions: [
            {
              type: 'ground-station-selected',
              description: 'Select ground station',
              mustMaintain: true,
              maintainUntilObjectiveComplete: true,
              params: { groundStationId: 'gs-1' },
            },
            // Add second condition that won't be satisfied to prevent objective completion
            {
              type: 'mission-brief-opened',
              description: 'Open special brief',
              mustMaintain: false,
              params: { boxId: 'never-opened-brief' },
            },
          ],
        }),
      ];

      const conditionChangedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_CONDITION_CHANGED, conditionChangedCallback);

      ObjectivesManager.initialize(objectives);

      // Satisfy first condition
      eventBus.emit(Events.ASSET_SELECTED, { type: 'ground-station', id: 'gs-1' });
      eventBus.emit(Events.UPDATE, 16);

      // Unsatisfy first condition
      eventBus.emit(Events.ASSET_SELECTED, { type: 'satellite', id: 'sat-1' });
      eventBus.emit(Events.UPDATE, 16);

      const unsatisfiedCall = conditionChangedCallback.mock.calls.find((call) => call[0].isSatisfied === false);

      expect(unsatisfiedCall).toBeDefined();
      expect(unsatisfiedCall[0]).toMatchObject({
        objectiveId: 'obj-1',
        conditionIndex: 0,
        isSatisfied: false,
      });
    });
  });

  describe('MaintainUntilObjectiveComplete Behavior', () => {
    it('should reset maintenance complete when condition lost with maintainUntilObjectiveComplete', () => {
      const objectives = [
        createTestObjective({
          id: 'maintain-obj',
          conditionLogic: 'AND',
          conditions: [
            {
              type: 'ground-station-selected',
              description: 'Must maintain until complete',
              mustMaintain: true,
              maintainUntilObjectiveComplete: true,
              params: { groundStationId: 'gs-1' },
            },
            // Add second condition to prevent objective completion
            {
              type: 'mission-brief-opened',
              description: 'Blocker condition',
              mustMaintain: false,
              params: { boxId: 'blocker-brief' },
            },
          ],
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      // Satisfy first condition
      eventBus.emit(Events.ASSET_SELECTED, { type: 'ground-station', id: 'gs-1' });
      eventBus.emit(Events.UPDATE, 16);

      const state = manager.getObjectiveState('maintain-obj');
      expect(state?.conditionStates[0].isMaintenanceComplete).toBe(true);

      // Unsatisfy first condition
      eventBus.emit(Events.ASSET_SELECTED, { type: 'satellite', id: 'sat-1' });
      eventBus.emit(Events.UPDATE, 16);

      // Maintenance complete should be reset
      expect(state?.conditionStates[0].isMaintenanceComplete).toBe(false);
    });

    it('should track lost timestamps when condition lost', () => {
      const objectives = [
        createTestObjective({
          id: 'maintain-obj',
          conditions: [
            {
              type: 'ground-station-selected',
              description: 'Track losses',
              mustMaintain: true,
              // A timed hold: since B8 an untimed mustMaintain completes on its first true frame
              maintainDuration: 10,
              params: { groundStationId: 'gs-1' },
            },
          ],
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      // Satisfy and then unsatisfy multiple times
      eventBus.emit(Events.ASSET_SELECTED, { type: 'ground-station', id: 'gs-1' });
      eventBus.emit(Events.UPDATE, 16);

      eventBus.emit(Events.ASSET_SELECTED, { type: 'satellite', id: 'sat-1' });
      eventBus.emit(Events.UPDATE, 16);

      eventBus.emit(Events.ASSET_SELECTED, { type: 'ground-station', id: 'gs-1' });
      eventBus.emit(Events.UPDATE, 16);

      eventBus.emit(Events.ASSET_SELECTED, { type: 'satellite', id: 'sat-1' });
      eventBus.emit(Events.UPDATE, 16);

      const state = manager.getObjectiveState('maintain-obj');
      expect(state?.conditionStates[0].lostTimestamps?.length).toBe(2);
    });
  });

  describe('Non-fatal timeouts (Phase 26 D2)', () => {
    it('stops the timer, deducts half the points once and keeps the objective open', () => {
      const objectives = [createTestObjective({ id: 'slow-obj', points: 15, timeLimitSeconds: 2, timerStartTrigger: 'on-scenario-load' })];
      const failedCallback = vi.fn();
      const penaltyCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_FAILED, failedCallback);
      eventBus.on(Events.TIME_PENALTY_APPLIED, penaltyCallback);
      const manager = ObjectivesManager.initialize(objectives);

      advanceSimTime(5000, { emitUpdate: true });

      const state = manager.getObjectiveState('slow-obj');
      expect(failedCallback).not.toHaveBeenCalled();
      expect(state?.isFailed).toBe(false);
      expect(state?.timedOut).toBe(true);
      expect(state?.isTimerRunning).toBe(false);
      expect(state?.timePenaltyPoints).toBe(8);
      expect(penaltyCallback).toHaveBeenCalledTimes(1);
      expect(penaltyCallback).toHaveBeenCalledWith(expect.objectContaining({ objectiveId: 'slow-obj', pointsDeducted: 8 }));

      // Still completable in overtime
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);
      expect(manager.getObjectiveState('slow-obj')?.isCompleted).toBe(true);
    });

    it('uses timeoutPenaltyPoints when the author sets it', () => {
      const objectives = [createTestObjective({ id: 'slow-obj', points: 15, timeLimitSeconds: 2, timeoutPenaltyPoints: 3, timerStartTrigger: 'on-scenario-load' })];
      const manager = ObjectivesManager.initialize(objectives);

      manager.applyTimeSkip(10_000);

      expect(manager.getObjectiveState('slow-obj')?.timePenaltyPoints).toBe(3);
    });
  });

  describe('ops-log-entry (Phase 26)', () => {
    afterEach(() => OpsLogManager.destroy());

    it('needs an operator-typed entry with every keyword group, ignoring system entries', () => {
      const opsLog = OpsLogManager.initialize();
      const objectives = [
        createTestObjective({
          id: 'log-obj',
          conditions: [{ type: 'ops-log-entry', description: 'Log the bypass', mustMaintain: false, params: { logKeywords: ['manual|bypass', 'acu'] } }],
        }),
      ];
      const manager = ObjectivesManager.initialize(objectives);

      opsLog.log('ACU switched to manual bypass', 'system');
      eventBus.emit(Events.UPDATE, 16);
      expect(manager.getObjectiveState('log-obj')?.isCompleted).toBe(false);

      opsLog.log('Took ACU to MANUAL after automation fault', 'action', 'operator');
      eventBus.emit(Events.UPDATE, 16);
      expect(manager.getObjectiveState('log-obj')?.isCompleted).toBe(true);
    });

    it('rejects entries shorter than logMinLength', () => {
      const opsLog = OpsLogManager.initialize();
      const objectives = [createTestObjective({ id: 'log-obj', conditions: [{ type: 'ops-log-entry', description: 'Log it', mustMaintain: false, params: {} }] })];
      const manager = ObjectivesManager.initialize(objectives);

      opsLog.log('ok', 'action', 'operator');
      eventBus.emit(Events.UPDATE, 16);
      expect(manager.getObjectiveState('log-obj')?.isCompleted).toBe(false);
    });

    it('lets entries typed since activation share the keywords between them', () => {
      const opsLog = OpsLogManager.initialize();
      const params = { logKeywords: ['me-02|maine', 'safe|maintenance|parked'], logMinLength: 20 };
      const objectives = [createTestObjective({ id: 'log-obj', conditions: [{ type: 'ops-log-entry', description: 'Log the handover', mustMaintain: false, params }] })];
      const manager = ObjectivesManager.initialize(objectives);

      opsLog.log('ME-02 has TM-1 now', 'action', 'operator');
      eventBus.emit(Events.UPDATE, 16);
      expect(manager.getObjectiveState('log-obj')?.isCompleted).toBe(false);

      opsLog.log('VT-01 parked', 'action', 'operator');
      eventBus.emit(Events.UPDATE, 16);
      expect(manager.getObjectiveState('log-obj')?.isCompleted).toBe(true);
    });

    it('does not pool entries typed before the objective activated', () => {
      const opsLog = OpsLogManager.initialize();
      opsLog.log('ME-02 has TM-1 now', 'action', 'operator');
      SimClock.setScenarioNowMs(SimClock.nowMs() + 60_000);
      const params = { logKeywords: ['me-02|maine', 'safe|maintenance|parked'], logMinLength: 20 };
      const objectives = [createTestObjective({ id: 'log-obj', conditions: [{ type: 'ops-log-entry', description: 'Log the handover', mustMaintain: false, params }] })];
      const manager = ObjectivesManager.initialize(objectives);

      opsLog.log('VT-01 parked for maintenance', 'action', 'operator');
      eventBus.emit(Events.UPDATE, 16);
      expect(manager.getObjectiveState('log-obj')?.isCompleted).toBe(false);
    });
  });

  describe('Countdown hold (Phase 26 D2)', () => {
    afterEach(() => CountdownHold.reset());

    it('freezes objective and scenario countdowns while held, and resumes after', () => {
      const objectives = [createTestObjective({ id: 'timed-obj', timeLimitSeconds: 60, timerStartTrigger: 'on-scenario-load' })];
      const manager = ObjectivesManager.initialize(objectives, 300);

      CountdownHold.set('dialog', true);
      advanceSimTime(5000, { emitUpdate: true });
      expect(manager.getObjectiveState('timed-obj')?.timeRemainingSeconds).toBe(60);
      expect(manager.getScenarioTimeRemaining()).toBe(300);

      CountdownHold.set('dialog', false);
      advanceSimTime(5000, { emitUpdate: true });
      expect(manager.getObjectiveState('timed-obj')?.timeRemainingSeconds).toBe(55);
    });

    it('holds while a quiz is open and releases when it is completed', () => {
      const objectives = [createTestObjective({ id: 'timed-obj', timeLimitSeconds: 60, timerStartTrigger: 'on-scenario-load' })];
      const manager = ObjectivesManager.initialize(objectives);

      eventBus.emit(Events.QUIZ_SHOW, { objectiveId: 'timed-obj', conditionIndex: 0 } as never);
      expect(CountdownHold.isHeld()).toBe(true);
      advanceSimTime(3000, { emitUpdate: true });
      expect(manager.getObjectiveState('timed-obj')?.timeRemainingSeconds).toBe(60);

      eventBus.emit(Events.QUIZ_COMPLETED, { objectiveId: 'timed-obj', conditionIndex: 0, totalAttempts: 1, totalPointsDeducted: 0 });
      expect(CountdownHold.isHeld()).toBe(false);
    });

    it('keeps the objective timer running through a passed quiz so a half-done objective stays timed', () => {
      const objectives = [createTestObjective({ id: 'timed-obj', timeLimitSeconds: 60, timerStartTrigger: 'on-scenario-load' })];
      const manager = ObjectivesManager.initialize(objectives);

      eventBus.emit(Events.QUIZ_PASSED, { objectiveId: 'timed-obj', conditionIndex: 0, attempts: 1, pointsDeducted: 0 });
      eventBus.emit(Events.QUIZ_COMPLETED, { objectiveId: 'timed-obj', conditionIndex: 0, totalAttempts: 1, totalPointsDeducted: 0 });

      expect(manager.getObjectiveState('timed-obj')?.isTimerRunning).toBe(true);
    });
  });

  describe('Failed Objectives', () => {
    it('should not complete failed objectives', () => {
      const objectives = [
        createTestObjective({
          id: 'failed-obj',
          timeLimitSeconds: 2,
          timerStartTrigger: 'on-scenario-load',
          timeoutFails: true,
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      // Let the objective timeout
      advanceSimTime(3000, { emitUpdate: true });

      // Try to satisfy conditions after failure
      ObjectivesManager.registerOpenedBox('mission-brief-1');
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });

    it('should skip failed objectives in update loop', () => {
      const objectives = [
        createTestObjective({
          id: 'failed-obj',
          timeLimitSeconds: 2,
          timerStartTrigger: 'on-scenario-load',
          timeoutFails: true,
        }),
      ];

      const manager = ObjectivesManager.initialize(objectives);

      // Let the objective timeout
      advanceSimTime(3000, { emitUpdate: true });

      const state = manager.getObjectiveState('failed-obj');
      expect(state?.isFailed).toBe(true);
      expect(state?.isCompleted).toBe(false);
    });
  });

  describe('Custom Condition Type', () => {
    it('should evaluate custom condition with evaluator function', () => {
      let customValue = false;

      const objectives = [
        createTestObjective({
          id: 'custom-obj',
          conditions: [
            {
              type: 'custom',
              description: 'Custom evaluator',
              mustMaintain: false,
              params: {
                evaluator: () => customValue,
              },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).not.toHaveBeenCalled();

      customValue = true;
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('should return false for custom condition without evaluator', () => {
      const objectives = [
        createTestObjective({
          id: 'custom-obj',
          conditions: [
            {
              type: 'custom',
              description: 'No evaluator',
              mustMaintain: false,
              params: {},
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);

      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).not.toHaveBeenCalled();
    });
  });

  describe('Service Continuity Condition', () => {
    it('should always pass service-continuity condition (placeholder)', () => {
      const objectives = [
        createTestObjective({
          id: 'service-obj',
          conditions: [
            {
              type: 'service-continuity',
              description: 'Maintain service',
              mustMaintain: false,
              params: { maxPacketLoss: 0.01 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('Antenna Conditions', () => {
    it('should evaluate antenna-locked condition when locked', () => {
      mockAntennaState.isLocked = true;

      const objectives = [
        createTestObjective({
          id: 'antenna-obj',
          conditions: [{ type: 'antenna-locked', description: 'Lock antenna', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate antenna-locked with specific satellite', () => {
      mockAntennaState.isLocked = true;
      mockAntennaState.azimuth = 180;
      mockAntennaState.elevation = 45;

      const objectives = [
        createTestObjective({
          id: 'antenna-obj',
          conditions: [
            {
              type: 'antenna-locked',
              description: 'Lock to satellite',
              mustMaintain: false,
              params: { satelliteId: 12345 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should fail antenna-locked when satellite not found', () => {
      mockAntennaState.isLocked = true;

      const objectives = [
        createTestObjective({
          id: 'antenna-obj',
          conditions: [
            {
              type: 'antenna-locked',
              description: 'Lock to satellite',
              mustMaintain: false,
              params: { satelliteId: 99999 }, // Non-existent satellite
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });

    it('should evaluate antenna-position condition', () => {
      mockAntennaState.azimuth = 180;
      mockAntennaState.elevation = 45;

      const objectives = [
        createTestObjective({
          id: 'position-obj',
          conditions: [
            {
              type: 'antenna-position',
              description: 'Position antenna',
              mustMaintain: false,
              params: { azimuth: 180, elevation: 45, tolerance: 1 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should handle antenna-position with azimuth wraparound', () => {
      mockAntennaState.azimuth = 359;

      const objectives = [
        createTestObjective({
          id: 'position-obj',
          conditions: [
            {
              type: 'antenna-position',
              description: 'Position antenna',
              mustMaintain: false,
              params: { azimuth: 1, tolerance: 3 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate antenna-beacon-frequency-set condition', () => {
      mockAntennaState.beaconFrequencyHz = 3700e6;

      const objectives = [
        createTestObjective({
          id: 'beacon-obj',
          conditions: [
            {
              type: 'antenna-beacon-frequency-set',
              description: 'Set beacon frequency',
              mustMaintain: false,
              params: { beaconFrequency: 3700e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate antenna-tracking-mode-set condition', () => {
      // Step-track is an optimization layer on top of program-track,
      // so we need program-track mode with isStepTrackEnabled = true
      mockAntennaState.trackingMode = 'program-track';
      (mockAntennaState as Record<string, unknown>).isStepTrackEnabled = true;

      const objectives = [
        createTestObjective({
          id: 'tracking-obj',
          conditions: [
            {
              type: 'antenna-tracking-mode-set',
              description: 'Set tracking mode',
              mustMaintain: false,
              params: { trackingMode: 'step-track' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate antenna-polarization-set condition', () => {
      (mockAntennaState as Record<string, unknown>).circularHandedness = 'RHCP';

      const objectives = [
        createTestObjective({
          id: 'pol-obj',
          conditions: [
            {
              type: 'antenna-polarization-set',
              description: 'Feed on RHCP',
              mustMaintain: false,
              params: { circularHandedness: 'RHCP' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should fail antenna-polarization-set on wrong handedness or missing param', () => {
      (mockAntennaState as Record<string, unknown>).circularHandedness = 'LHCP';

      const objectives = [
        createTestObjective({
          id: 'pol-obj',
          conditions: [
            {
              type: 'antenna-polarization-set',
              description: 'Feed on RHCP',
              mustMaintain: false,
              params: { circularHandedness: 'RHCP' },
            },
          ],
        }),
        createTestObjective({
          id: 'pol-obj-noparam',
          conditions: [{ type: 'antenna-polarization-set', description: 'No target given', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });

    it('should evaluate antenna-beacon-locked condition', () => {
      mockAntennaState.isBeaconLocked = true;

      const objectives = [
        createTestObjective({
          id: 'beacon-lock-obj',
          conditions: [{ type: 'antenna-beacon-locked', description: 'Lock beacon', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('antenna-beacon-locked with noradId needs that satellite as the target', () => {
      mockAntennaState.isBeaconLocked = true;
      (mockAntennaState as { targetSatelliteId?: number }).targetSatelliteId = 61525;

      const objectives = [
        createTestObjective({
          id: 'beacon-lock-target-obj',
          conditions: [{ type: 'antenna-beacon-locked', description: 'AURORA-7 beacon', params: { noradId: 28899 }, mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);
      // Locked, but on the previous satellite's beacon
      expect(completedCallback).not.toHaveBeenCalled();

      (mockAntennaState as { targetSatelliteId?: number }).targetSatelliteId = 28899;
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate feed-heater-enabled condition', () => {
      mockAntennaState.isHeaterEnabled = true;

      const objectives = [
        createTestObjective({
          id: 'heater-obj',
          conditions: [{ type: 'feed-heater-enabled', description: 'Enable heater', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('GPSDO Conditions', () => {
    it('should evaluate gpsdo-locked condition', () => {
      mockGpsdoState.isLocked = true;

      const objectives = [
        createTestObjective({
          id: 'gpsdo-obj',
          conditions: [{ type: 'gpsdo-locked', description: 'Lock GPSDO', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate gpsdo-warmed-up condition', () => {
      mockGpsdoState.isPowered = true;
      mockGpsdoState.warmupTimeRemaining = 0;
      mockGpsdoState.temperature = 70;

      const objectives = [
        createTestObjective({
          id: 'gpsdo-obj',
          conditions: [{ type: 'gpsdo-warmed-up', description: 'GPSDO warmed up', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate gpsdo-gnss-locked condition', () => {
      mockGpsdoState.isPowered = true;
      mockGpsdoState.gnssSignalPresent = true;
      mockGpsdoState.satelliteCount = 6;

      const objectives = [
        createTestObjective({
          id: 'gpsdo-obj',
          conditions: [{ type: 'gpsdo-gnss-locked', description: 'GNSS locked', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate gpsdo-stability condition', () => {
      mockGpsdoState.isPowered = true;
      mockGpsdoState.isLocked = true;
      mockGpsdoState.frequencyAccuracy = 3;
      mockGpsdoState.allanDeviation = 3;
      mockGpsdoState.phaseNoise = -130;

      const objectives = [
        createTestObjective({
          id: 'gpsdo-obj',
          conditions: [
            {
              type: 'gpsdo-stability',
              description: 'GPSDO stable',
              mustMaintain: false,
              params: { maxFrequencyAccuracy: 5 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate gpsdo-not-in-holdover condition', () => {
      mockGpsdoState.isPowered = true;
      mockGpsdoState.isInHoldover = false;

      const objectives = [
        createTestObjective({
          id: 'gpsdo-obj',
          conditions: [{ type: 'gpsdo-not-in-holdover', description: 'Not in holdover', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('Observation gate dwell', () => {
    // The gate must not tick the instant the tab opens: the operator needs
    // time to read the panel. Tab presence is driven through TabbedCanvas.
    let tabSpy: ReturnType<typeof vi.spyOn>;

    const observedGpsdoLock = (params: Record<string, unknown> = {}) =>
      createTestObjective({
        id: 'ref-check',
        conditions: [
          {
            type: 'gpsdo-locked',
            description: 'GPSDO Locked',
            mustMaintain: true,
            params: { requiresObservation: true, observationTab: 'gps-timing', ...params },
          },
        ],
      });

    const isRead = () => ObjectivesManager.getInstance().getObjectiveState('ref-check')?.conditionStates[0].isSatisfied ?? false;

    beforeEach(() => {
      mockGpsdoState.isLocked = true;
      tabSpy = vi.spyOn(TabbedCanvas, 'getActiveTab').mockReturnValue('gps-timing');
    });

    afterEach(() => {
      tabSpy.mockRestore();
    });

    it('waits the default dwell on the observation tab before latching', () => {
      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize([observedGpsdoLock()]);
      eventBus.emit(Events.UPDATE, 1000);
      expect(isRead()).toBe(false);

      eventBus.emit(Events.UPDATE, 1000);
      expect(isRead()).toBe(true);

      // mustMaintain completes on the frame after the latch
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('restarts the dwell when the operator leaves the tab', () => {
      ObjectivesManager.initialize([observedGpsdoLock()]);
      eventBus.emit(Events.UPDATE, 1500);
      expect(isRead()).toBe(false);

      tabSpy.mockReturnValue('dashboard');
      eventBus.emit(Events.UPDATE, 16);

      tabSpy.mockReturnValue('gps-timing');
      eventBus.emit(Events.UPDATE, 1500);
      expect(isRead()).toBe(false);

      eventBus.emit(Events.UPDATE, 500);
      expect(isRead()).toBe(true);
    });

    it('never latches while the observation tab is not active', () => {
      tabSpy.mockReturnValue('dashboard');

      ObjectivesManager.initialize([observedGpsdoLock()]);
      eventBus.emit(Events.UPDATE, 5000);

      expect(isRead()).toBe(false);
    });

    it('observationDwellSeconds: 0 keeps the first-frame latch', () => {
      ObjectivesManager.initialize([observedGpsdoLock({ observationDwellSeconds: 0 })]);
      eventBus.emit(Events.UPDATE, 16);

      expect(isRead()).toBe(true);
    });

    it('stays latched after the operator navigates away', () => {
      ObjectivesManager.initialize([observedGpsdoLock()]);
      eventBus.emit(Events.UPDATE, 2000);
      expect(isRead()).toBe(true);

      tabSpy.mockReturnValue('dashboard');
      eventBus.emit(Events.UPDATE, 16);
      expect(isRead()).toBe(true);
    });

    it('keeps the dwell across a false frame shorter than the grace', () => {
      // A LEO pass drops one throttled low frame every second; that must not
      // send a C/N read back to zero or the dwell could never be met.
      ObjectivesManager.initialize([observedGpsdoLock()]);
      eventBus.emit(Events.UPDATE, 1000);
      expect(isRead()).toBe(false);

      mockGpsdoState.isLocked = false;
      eventBus.emit(Events.UPDATE, 16);
      expect(isRead()).toBe(false);

      mockGpsdoState.isLocked = true;
      eventBus.emit(Events.UPDATE, 1000);
      expect(isRead()).toBe(true);
    });

    it('restarts the dwell once a false gap outlasts the grace', () => {
      ObjectivesManager.initialize([observedGpsdoLock()]);
      eventBus.emit(Events.UPDATE, 1000);

      mockGpsdoState.isLocked = false;
      eventBus.emit(Events.UPDATE, 600);

      mockGpsdoState.isLocked = true;
      eventBus.emit(Events.UPDATE, 1000);
      expect(isRead()).toBe(false);

      eventBus.emit(Events.UPDATE, 1000);
      expect(isRead()).toBe(true);
    });
  });

  describe('BUC Conditions', () => {
    it('should evaluate buc-locked condition', () => {
      mockBucState.isExtRefLocked = true;

      const objectives = [
        createTestObjective({
          id: 'buc-obj',
          conditions: [{ type: 'buc-locked', description: 'Lock BUC', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate buc-reference-locked condition', () => {
      mockBucState.isPowered = true;
      mockBucState.isExtRefLocked = true;
      mockBucState.frequencyError = 0;

      const objectives = [
        createTestObjective({
          id: 'buc-obj',
          conditions: [{ type: 'buc-reference-locked', description: 'BUC ref locked', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate buc-muted condition', () => {
      mockBucState.isPowered = true;
      mockBucState.isMuted = true;

      const objectives = [
        createTestObjective({
          id: 'buc-obj',
          conditions: [{ type: 'buc-muted', description: 'BUC muted', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate buc-unmuted condition', () => {
      mockBucState.isPowered = true;
      mockBucState.isMuted = false;

      const objectives = [
        createTestObjective({
          id: 'buc-obj',
          conditions: [{ type: 'buc-unmuted', description: 'BUC unmuted', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate buc-current-normal condition', () => {
      mockBucState.isPowered = true;
      mockBucState.currentDraw = 3.5;

      const objectives = [
        createTestObjective({
          id: 'buc-obj',
          conditions: [
            {
              type: 'buc-current-normal',
              description: 'Current normal',
              mustMaintain: false,
              params: { maxCurrentDraw: 4.5 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate buc-not-saturated condition', () => {
      mockBucState.isPowered = true;
      mockBucState.outputPower = 30;
      mockBucState.saturationPower = 40;

      const objectives = [
        createTestObjective({
          id: 'buc-obj',
          conditions: [{ type: 'buc-not-saturated', description: 'Not saturated', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('LNB Conditions', () => {
    it('should evaluate lnb-reference-locked condition', () => {
      mockLnbState.isPowered = true;
      mockLnbState.isExtRefLocked = true;
      mockLnbState.frequencyError = 0;

      const objectives = [
        createTestObjective({
          id: 'lnb-obj',
          conditions: [{ type: 'lnb-reference-locked', description: 'LNB locked', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate lnb-lo-set condition', () => {
      mockLnbState.isPowered = true;
      mockLnbState.loFrequency = 5150e6;

      const objectives = [
        createTestObjective({
          id: 'lnb-obj',
          conditions: [
            {
              type: 'lnb-lo-set',
              description: 'LO set',
              mustMaintain: false,
              params: { loFrequency: 5150e6, loFrequencyTolerance: 1e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate lnb-gain-set condition', () => {
      mockLnbState.isPowered = true;
      mockLnbState.gain = 55;

      const objectives = [
        createTestObjective({
          id: 'lnb-obj',
          conditions: [
            {
              type: 'lnb-gain-set',
              description: 'Gain set',
              mustMaintain: false,
              params: { gain: 55, gainTolerance: 2 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate lnb-thermally-stable condition', () => {
      // 19.6: powered past its stabilization time and locked to the reference
      mockLnbState.isPowered = true;
      mockLnbState.isExtRefLocked = true;
      mockLnbState.noiseTemperature = 80;
      mockLnbState.temperature = 35;

      const objectives = [
        createTestObjective({
          id: 'lnb-obj',
          conditions: [{ type: 'lnb-thermally-stable', description: 'Thermally stable', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate lnb-noise-performance condition', () => {
      mockLnbState.isPowered = true;
      mockLnbState.noiseTemperature = 80;

      const objectives = [
        createTestObjective({
          id: 'lnb-obj',
          conditions: [
            {
              type: 'lnb-noise-performance',
              description: 'Noise performance',
              mustMaintain: false,
              params: { maxNoiseTemperature: 100 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('HPA Conditions', () => {
    it('should evaluate hpa-enabled condition', () => {
      mockHpaState.isPowered = true;
      mockHpaState.isHpaEnabled = true;

      const objectives = [
        createTestObjective({
          id: 'hpa-obj',
          conditions: [{ type: 'hpa-enabled', description: 'HPA enabled', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate hpa-disabled condition', () => {
      mockHpaState.isPowered = true;
      mockHpaState.isHpaEnabled = false;

      const objectives = [
        createTestObjective({
          id: 'hpa-obj',
          conditions: [{ type: 'hpa-disabled', description: 'HPA disabled', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate hpa-back-off-set condition', () => {
      mockHpaState.isPowered = true;
      mockHpaState.backOff = 3;

      const objectives = [
        createTestObjective({
          id: 'hpa-obj',
          conditions: [
            {
              type: 'hpa-back-off-set',
              description: 'Back-off set',
              mustMaintain: false,
              params: { backOff: 3, backOffTolerance: 0.5 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate hpa-not-overdriven condition', () => {
      mockHpaState.isPowered = true;
      mockHpaState.isHpaEnabled = true; // Phase 35 s04-F5: a disabled HPA is not within limits
      mockHpaState.isOverdriven = false;

      const objectives = [
        createTestObjective({
          id: 'hpa-obj',
          conditions: [{ type: 'hpa-not-overdriven', description: 'Not overdriven', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate hpa-output-power-set condition', () => {
      mockHpaState.isPowered = true;
      mockHpaState.isHpaEnabled = true;
      mockHpaState.outputPower = 50;

      const objectives = [
        createTestObjective({
          id: 'hpa-obj',
          conditions: [
            {
              type: 'hpa-output-power-set',
              description: 'Output power set',
              mustMaintain: false,
              params: { minOutputPower: 45 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('Equipment Power Conditions', () => {
    it('should evaluate equipment-powered for antenna', () => {
      mockAntennaState.isPowered = true;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'Antenna powered',
              mustMaintain: false,
              params: { equipment: 'antenna' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-powered for gpsdo', () => {
      mockGpsdoState.isPowered = true;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'GPSDO powered',
              mustMaintain: false,
              params: { equipment: 'gpsdo' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-powered for buc', () => {
      mockBucState.isPowered = true;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'BUC powered',
              mustMaintain: false,
              params: { equipment: 'buc' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-powered for lnb', () => {
      mockLnbState.isPowered = true;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'LNB powered',
              mustMaintain: false,
              params: { equipment: 'lnb' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-powered for hpa', () => {
      mockHpaState.isPowered = true;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'HPA powered',
              mustMaintain: false,
              params: { equipment: 'hpa' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-powered for filter', () => {
      mockFilterState.isPowered = true;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'Filter powered',
              mustMaintain: false,
              params: { equipment: 'filter' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-powered for spectrum-analyzer (always true)', () => {
      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'Spectrum analyzer powered',
              mustMaintain: false,
              params: { equipment: 'spectrum-analyzer' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-powered for transmitter', () => {
      mockTransmitterModemState.isPowered = true;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'Transmitter powered',
              mustMaintain: false,
              params: { equipment: 'transmitter' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-not-powered for antenna', () => {
      mockAntennaState.isPowered = false;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-not-powered',
              description: 'Antenna not powered',
              mustMaintain: false,
              params: { equipment: 'antenna' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-not-powered for gpsdo', () => {
      mockGpsdoState.isPowered = false;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-not-powered',
              description: 'GPSDO not powered',
              mustMaintain: false,
              params: { equipment: 'gpsdo' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-not-powered for hpa', () => {
      mockHpaState.isPowered = false;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-not-powered',
              description: 'HPA not powered',
              mustMaintain: false,
              params: { equipment: 'hpa' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate equipment-not-powered for transmitter', () => {
      mockTransmitterModemState.isPowered = false;

      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-not-powered',
              description: 'Transmitter not powered',
              mustMaintain: false,
              params: { equipment: 'transmitter' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should return false for equipment-powered with unknown equipment', () => {
      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'Unknown powered',
              mustMaintain: false,
              params: { equipment: 'unknown' as any },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });

    it('should return false for equipment-not-powered with unknown equipment', () => {
      const objectives = [
        createTestObjective({
          id: 'power-obj',
          conditions: [
            {
              type: 'equipment-not-powered',
              description: 'Unknown not powered',
              mustMaintain: false,
              params: { equipment: 'unknown' as any },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });
  });

  describe('Spectrum Analyzer Conditions', () => {
    it('should evaluate signal-detected condition', () => {
      mockInputSignals = [{ signalId: 'test-signal', power: -40, frequency: 70e6, bandwidth: 1e6 }];

      const objectives = [
        createTestObjective({
          id: 'signal-obj',
          conditions: [{ type: 'signal-detected', description: 'Signal detected', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate signal-detected with specific signalId', () => {
      mockInputSignals = [{ signalId: 'target-signal', power: -40, frequency: 70e6, bandwidth: 1e6 }];

      const objectives = [
        createTestObjective({
          id: 'signal-obj',
          conditions: [
            {
              type: 'signal-detected',
              description: 'Specific signal detected',
              mustMaintain: false,
              params: { signalId: 'target-signal' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate signal-detected with minPower', () => {
      mockInputSignals = [{ signalId: 'target-signal', power: -40, frequency: 70e6, bandwidth: 1e6 }];

      const objectives = [
        createTestObjective({
          id: 'signal-obj',
          conditions: [
            {
              type: 'signal-detected',
              description: 'Signal at power level',
              mustMaintain: false,
              params: { signalId: 'target-signal', minPower: -50 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('does not count a signal outside the analyzer window (Phase 27 B2)', () => {
      // Analyzer at 70 MHz / 40 MHz span shows 50-90 MHz; a 1 MHz carrier at 120 MHz is off-screen
      mockInputSignals = [{ signalId: 'beacon', power: -40, frequency: 120e6, bandwidth: 1e6 }];
      const objectives = [
        createTestObjective({
          id: 'signal-obj',
          conditions: [{ type: 'signal-detected', description: 'Beacon on screen', mustMaintain: false, params: { signalId: 'beacon' } }],
        }),
      ];
      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).not.toHaveBeenCalled();

      // Retune the analyzer onto it
      mockSpectrumAnalyzerState.centerFrequency = 118e6;
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('counts a wide carrier that only partly overlaps the window', () => {
      mockSpectrumAnalyzerState.centerFrequency = 70e6;
      mockSpectrumAnalyzerState.span = 2e3;
      mockInputSignals = [{ signalId: 'carrier', power: -40, frequency: 75e6, bandwidth: 36e6 }];
      const objectives = [
        createTestObjective({
          id: 'signal-obj',
          conditions: [{ type: 'signal-detected', description: 'Carrier', mustMaintain: false, params: { signalId: 'carrier' } }],
        }),
      ];
      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('counts an off-screen signal with anyTuning', () => {
      mockInputSignals = [{ signalId: 'beacon', power: -40, frequency: 120e6, bandwidth: 1e6 }];
      const objectives = [
        createTestObjective({
          id: 'signal-obj',
          conditions: [{ type: 'signal-detected', description: 'Beacon anywhere', mustMaintain: false, params: { signalId: 'beacon', anyTuning: true } }],
        }),
      ];
      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate signal-level-correct condition', () => {
      mockInputSignals = [{ signalId: 'target-signal', power: -40, frequency: 70e6, bandwidth: 1e6 }];

      const objectives = [
        createTestObjective({
          id: 'signal-obj',
          conditions: [
            {
              type: 'signal-level-correct',
              description: 'Signal level correct',
              mustMaintain: false,
              params: { signalId: 'target-signal', minPower: -50 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate frequency-set condition', () => {
      mockSpectrumAnalyzerState.centerFrequency = 70e6;

      const objectives = [
        createTestObjective({
          id: 'freq-obj',
          conditions: [
            {
              type: 'frequency-set',
              description: 'Frequency set',
              mustMaintain: false,
              params: { frequency: 70e6, frequencyTolerance: 1e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate speca-span-set condition', () => {
      mockSpectrumAnalyzerState.span = 40e6;

      const objectives = [
        createTestObjective({
          id: 'span-obj',
          conditions: [
            {
              type: 'speca-span-set',
              description: 'Span set',
              mustMaintain: false,
              params: { span: 40e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('honours spanTolerance on speca-span-set (it used to fall back to ±1 MHz)', () => {
      mockSpectrumAnalyzerState.span = 0.5e6;

      const objectives = [
        createTestObjective({
          id: 'span-tol-obj',
          conditions: [{ type: 'speca-span-set', description: 'Span 2 kHz', mustMaintain: false, params: { span: 2e3, spanTolerance: 100 } }],
        }),
      ];
      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).not.toHaveBeenCalled();

      mockSpectrumAnalyzerState.span = 2.05e3;
      eventBus.emit(Events.UPDATE, 16);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate speca-rbw-set condition', () => {
      mockSpectrumAnalyzerState.rbw = 100e3;

      const objectives = [
        createTestObjective({
          id: 'rbw-obj',
          conditions: [
            {
              type: 'speca-rbw-set',
              description: 'RBW set',
              mustMaintain: false,
              params: { rbw: 100e3 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate speca-rbw-set with null (automatic)', () => {
      mockSpectrumAnalyzerState.rbw = null;

      const objectives = [
        createTestObjective({
          id: 'rbw-obj',
          conditions: [
            {
              type: 'speca-rbw-set',
              description: 'RBW automatic',
              mustMaintain: false,
              params: { rbw: null },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate speca-reference-level-set condition', () => {
      mockSpectrumAnalyzerState.referenceLevel = -20;

      const objectives = [
        createTestObjective({
          id: 'ref-obj',
          conditions: [
            {
              type: 'speca-reference-level-set',
              description: 'Reference level set',
              mustMaintain: false,
              params: { referenceLevel: -20 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate speca-center-frequency condition', () => {
      mockSpectrumAnalyzerState.centerFrequency = 70e6;

      const objectives = [
        createTestObjective({
          id: 'center-obj',
          conditions: [
            {
              type: 'speca-center-frequency',
              description: 'Center frequency set',
              mustMaintain: false,
              params: { centerFrequency: 70e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate speca-noise-floor-visible condition', () => {
      mockInputSignals = [{ signalId: 'weak-signal', power: -70, frequency: 70e6, bandwidth: 1e6 }];

      const objectives = [
        createTestObjective({
          id: 'noise-obj',
          conditions: [
            {
              type: 'speca-noise-floor-visible',
              description: 'Noise floor visible',
              mustMaintain: false,
              params: { maxSignalStrength: -60 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate speca-min-amplitude condition', () => {
      mockSpectrumAnalyzerState.minAmplitude = -80;

      const objectives = [
        createTestObjective({
          id: 'amp-obj',
          conditions: [
            {
              type: 'speca-min-amplitude',
              description: 'Min amplitude set',
              mustMaintain: false,
              params: { minAmplitude: -80 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate speca-max-amplitude condition', () => {
      mockSpectrumAnalyzerState.maxAmplitude = -20;

      const objectives = [
        createTestObjective({
          id: 'amp-obj',
          conditions: [
            {
              type: 'speca-max-amplitude',
              description: 'Max amplitude set',
              mustMaintain: false,
              params: { maxAmplitude: -20 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('Filter Conditions', () => {
    it('should evaluate filter-bandwidth-set condition', () => {
      mockFilterState.bandwidthIndex = 6;

      const objectives = [
        createTestObjective({
          id: 'filter-obj',
          conditions: [
            {
              type: 'filter-bandwidth-set',
              description: 'Bandwidth set',
              mustMaintain: false,
              params: { bandwidthIndex: 6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate notch-filter-configured condition', () => {
      mockNotchFilterState.notches[0] = {
        enabled: true,
        centerFrequency: 70,
        bandwidth: 2,
        depth: 30,
      };

      const objectives = [
        createTestObjective({
          id: 'notch-obj',
          conditions: [
            {
              type: 'notch-filter-configured',
              description: 'Notch configured',
              mustMaintain: false,
              params: {
                notchCenterFrequency: 70,
                notchBandwidth: 2,
                notchDepth: 30,
              },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate notch-filter-configured with specific index', () => {
      mockNotchFilterState.notches[1] = {
        enabled: true,
        centerFrequency: 75,
        bandwidth: 3,
        depth: 25,
      };

      const objectives = [
        createTestObjective({
          id: 'notch-obj',
          conditions: [
            {
              type: 'notch-filter-configured',
              description: 'Notch at index configured',
              mustMaintain: false,
              params: {
                notchCenterFrequency: 75,
                notchIndex: 1,
              },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('Receiver Conditions', () => {
    it('should evaluate receiver-signal-locked condition', () => {
      mockReceiverHasLock = true;

      const objectives = [
        createTestObjective({
          id: 'rx-obj',
          conditions: [{ type: 'receiver-signal-locked', description: 'Signal locked', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate receiver-snr-threshold condition', () => {
      mockReceiverSnr = 15;

      const objectives = [
        createTestObjective({
          id: 'rx-obj',
          conditions: [
            {
              type: 'receiver-snr-threshold',
              description: 'SNR threshold met',
              mustMaintain: false,
              params: { minCNRatio: 10 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('holds a maxCNRatio reading for cnHoldSeconds before it counts', () => {
      mockReceiverSnr = 3;

      const objectives = [
        createTestObjective({
          id: 'fade-obj',
          conditions: [
            {
              type: 'receiver-snr-threshold',
              description: 'C/N steadily below 5 dB',
              mustMaintain: false,
              params: { maxCNRatio: 5, cnHoldSeconds: 2 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 1000);
      expect(completedCallback).not.toHaveBeenCalled();

      eventBus.emit(Events.UPDATE, 1000);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('resets the cnHoldSeconds run on a frame above maxCNRatio', () => {
      mockReceiverSnr = 3;

      const objectives = [
        createTestObjective({
          id: 'transient-obj',
          conditions: [
            {
              type: 'receiver-snr-threshold',
              description: 'C/N steadily below 5 dB',
              mustMaintain: false,
              params: { maxCNRatio: 5, cnHoldSeconds: 2 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 1500);

      // One transient frame back above the ceiling (the 1 s LEO throttle pattern)
      mockReceiverSnr = 15;
      eventBus.emit(Events.UPDATE, 16);

      mockReceiverSnr = 3;
      eventBus.emit(Events.UPDATE, 1500);
      expect(completedCallback).not.toHaveBeenCalled();

      eventBus.emit(Events.UPDATE, 500);
      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate receiver-afc-enabled condition (default target: on)', () => {
      (mockReceiverModemState as any).isAfcEnabled = true;

      const objectives = [
        createTestObjective({
          id: 'afc-obj',
          conditions: [{ type: 'receiver-afc-enabled', description: 'AFC engaged', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate receiver-afc-enabled with afcEnabled: false (manual tuning)', () => {
      // isAfcEnabled absent on the modem (legacy shape) counts as off
      const objectives = [
        createTestObjective({
          id: 'manual-obj',
          conditions: [
            {
              type: 'receiver-afc-enabled',
              description: 'Tuning by hand',
              mustMaintain: false,
              params: { afcEnabled: false },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should fail receiver-afc-enabled when AFC is off and target is on', () => {
      const objectives = [
        createTestObjective({
          id: 'afc-obj',
          conditions: [{ type: 'receiver-afc-enabled', description: 'AFC engaged', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });

    it('should evaluate rx-modem-frequency-set condition', () => {
      mockReceiverModemState.frequency = 70;

      const objectives = [
        createTestObjective({
          id: 'rx-obj',
          conditions: [
            {
              type: 'rx-modem-frequency-set',
              description: 'RX frequency set',
              mustMaintain: false,
              params: { frequency: 70e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate rx-modem-bandwidth-set condition', () => {
      mockReceiverModemState.bandwidth = 36;

      const objectives = [
        createTestObjective({
          id: 'rx-obj',
          conditions: [
            {
              type: 'rx-modem-bandwidth-set',
              description: 'RX bandwidth set',
              mustMaintain: false,
              params: { bandwidth: 36e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate rx-modem-modulation-set condition', () => {
      mockReceiverModemState.modulation = 'QPSK';

      const objectives = [
        createTestObjective({
          id: 'rx-obj',
          conditions: [
            {
              type: 'rx-modem-modulation-set',
              description: 'RX modulation set',
              mustMaintain: false,
              params: { modulation: 'QPSK' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate rx-modem-fec-set condition', () => {
      mockReceiverModemState.fec = '1/2';

      const objectives = [
        createTestObjective({
          id: 'rx-obj',
          conditions: [
            {
              type: 'rx-modem-fec-set',
              description: 'RX FEC set',
              mustMaintain: false,
              params: { fec: '1/2' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('Transmitter Conditions', () => {
    it('should evaluate tx-modem-frequency-set condition', () => {
      mockTransmitterModemState.ifSignal.frequency = 70e6;

      const objectives = [
        createTestObjective({
          id: 'tx-obj',
          conditions: [
            {
              type: 'tx-modem-frequency-set',
              description: 'TX frequency set',
              mustMaintain: false,
              params: { frequency: 70e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate tx-modem-power-set condition', () => {
      mockTransmitterModemState.ifSignal.power = -10;

      const objectives = [
        createTestObjective({
          id: 'tx-obj',
          conditions: [
            {
              type: 'tx-modem-power-set',
              description: 'TX power set',
              mustMaintain: false,
              params: { power: -10 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate tx-modem-bandwidth-set condition', () => {
      mockTransmitterModemState.ifSignal.bandwidth = 36e6;

      const objectives = [
        createTestObjective({
          id: 'tx-obj',
          conditions: [
            {
              type: 'tx-modem-bandwidth-set',
              description: 'TX bandwidth set',
              mustMaintain: false,
              params: { bandwidth: 36e6 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate tx-modem-modulation-set condition', () => {
      mockTransmitterModemState.ifSignal.modulation = 'QPSK';

      const objectives = [
        createTestObjective({
          id: 'tx-obj',
          conditions: [
            {
              type: 'tx-modem-modulation-set',
              description: 'TX modulation set',
              mustMaintain: false,
              params: { modulation: 'QPSK' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate tx-modem-fec-set condition', () => {
      mockTransmitterModemState.ifSignal.fec = '1/2';

      const objectives = [
        createTestObjective({
          id: 'tx-obj',
          conditions: [
            {
              type: 'tx-modem-fec-set',
              description: 'TX FEC set',
              mustMaintain: false,
              params: { fec: '1/2' },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate tx-modem-transmitting condition', () => {
      mockTransmitterModemState.isPowered = true;
      mockTransmitterModemState.isTransmitting = true;

      const objectives = [
        createTestObjective({
          id: 'tx-obj',
          conditions: [{ type: 'tx-modem-transmitting', description: 'Transmitting', mustMaintain: false }],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('Traffic Control Conditions', () => {
    it('should evaluate handover-complete condition', () => {
      mockTrafficOwner = 'gs-target';

      const objectives = [
        createTestObjective({
          id: 'handover-obj',
          conditions: [
            {
              type: 'handover-complete',
              description: 'Handover complete',
              mustMaintain: false,
              params: { targetGroundStationId: 'gs-target', satelliteId: 12345 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate traffic-owner condition', () => {
      mockTrafficOwner = 'gs-1';

      const objectives = [
        createTestObjective({
          id: 'traffic-obj',
          conditions: [
            {
              type: 'traffic-owner',
              description: 'Traffic owner',
              mustMaintain: false,
              params: { satelliteId: 12345 },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });

    it('should evaluate traffic-transferred condition', () => {
      mockTrafficOwner = 'gs-target';

      const objectives = [
        createTestObjective({
          id: 'transfer-obj',
          conditions: [
            {
              type: 'traffic-transferred',
              description: 'Traffic transferred',
              mustMaintain: false,
              params: {
                sourceStation: 'gs-source',
                targetStation: 'gs-target',
                satelliteId: 12345,
              },
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).toHaveBeenCalled();
    });
  });

  describe('Edge Cases and Error Handling', () => {
    it('should warn for unknown condition type', () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation();

      const objectives = [
        createTestObjective({
          id: 'unknown-obj',
          conditions: [{ type: 'unknown-condition' as any, description: 'Unknown', mustMaintain: false }],
        }),
      ];

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(consoleSpy).toHaveBeenCalledWith('Unknown condition type: unknown-condition');
      consoleSpy.mockRestore();
    });

    it('should handle missing required params gracefully', () => {
      const objectives = [
        createTestObjective({
          id: 'missing-params-obj',
          conditions: [
            {
              type: 'signal-level-correct',
              description: 'Missing params',
              mustMaintain: false,
              params: {}, // Missing signalId and minPower
            },
          ],
        }),
      ];

      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation();
      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should handle equipment-powered without equipment param', () => {
      const objectives = [
        createTestObjective({
          id: 'no-equip-obj',
          conditions: [
            {
              type: 'equipment-powered',
              description: 'No equipment',
              mustMaintain: false,
              params: {}, // Missing equipment
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
    });

    it('should handle antenna-position without required params', () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation();

      const objectives = [
        createTestObjective({
          id: 'pos-obj',
          conditions: [
            {
              type: 'antenna-position',
              description: 'No position',
              mustMaintain: false,
              params: {}, // Missing azimuth and elevation
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should handle notch-filter-configured without center frequency', () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation();

      const objectives = [
        createTestObjective({
          id: 'notch-obj',
          conditions: [
            {
              type: 'notch-filter-configured',
              description: 'No center freq',
              mustMaintain: false,
              params: {}, // Missing notchCenterFrequency
            },
          ],
        }),
      ];

      const completedCallback = vi.fn();
      eventBus.on(Events.OBJECTIVE_COMPLETED, completedCallback);

      ObjectivesManager.initialize(objectives);
      eventBus.emit(Events.UPDATE, 16);

      expect(completedCallback).not.toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('condition telemetry (authoring harness)', () => {
    const tick = () => eventBus.emit(Events.UPDATE, 16 as Milliseconds);

    it('should emit nothing while telemetry is off', () => {
      ObjectivesManager.initialize([createTestObjective()]);
      const listener = vi.fn();
      eventBus.on(Events.OBJECTIVE_CONDITION_EVALUATED, listener);

      tick();

      expect(listener).not.toHaveBeenCalled();
    });

    it('should emit one event per evaluated condition while enabled', () => {
      const manager = ObjectivesManager.initialize([createTestObjective()]);
      const listener = vi.fn();
      eventBus.on(Events.OBJECTIVE_CONDITION_EVALUATED, listener);

      manager.enableConditionTelemetry(true);
      tick();

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          objectiveId: 'test-objective-1',
          conditionIndex: 0,
          type: 'mission-brief-opened',
          isSatisfied: expect.any(Boolean),
        })
      );

      manager.enableConditionTelemetry(false);
      tick();

      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe('devCompleteThrough (authoring harness)', () => {
    const chain = () => [
      createTestObjective({ id: 'obj-1' }),
      createTestObjective({ id: 'obj-2', prerequisiteObjectiveIds: ['obj-1'] }),
      createTestObjective({ id: 'obj-3', prerequisiteObjectiveIds: ['obj-2'] }),
    ];

    afterEach(() => {
      window.DEVELOPER_MODE = false;
    });

    it('should refuse without DEVELOPER_MODE and leave state untouched', () => {
      window.DEVELOPER_MODE = false;
      const manager = ObjectivesManager.initialize(chain());
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      expect(manager.devCompleteThrough('obj-3')).toBeNull();
      expect(manager.getObjectiveState('obj-1')?.isCompleted).toBe(false);
      expect(manager.getObjectiveState('obj-3')?.isActive).toBe(false);
      warn.mockRestore();
    });

    it('should return null for an unknown objective id', () => {
      window.DEVELOPER_MODE = true;
      const manager = ObjectivesManager.initialize(chain());

      expect(manager.devCompleteThrough('nope')).toBeNull();
    });

    it('should complete every transitive prerequisite and activate the target', () => {
      window.DEVELOPER_MODE = true;
      const manager = ObjectivesManager.initialize(chain());

      const completed = manager.devCompleteThrough('obj-3');

      expect(completed?.sort()).toEqual(['obj-1', 'obj-2']);
      expect(manager.getObjectiveState('obj-1')?.isCompleted).toBe(true);
      expect(manager.getObjectiveState('obj-2')?.isCompleted).toBe(true);
      expect(manager.getObjectiveState('obj-2')?.conditionStates[0].isSatisfied).toBe(true);
      expect(manager.getObjectiveState('obj-3')?.isCompleted).toBe(false);
      expect(manager.getObjectiveState('obj-3')?.isActive).toBe(true);
    });

    it('should complete nothing when the target has no prerequisites', () => {
      window.DEVELOPER_MODE = true;
      const manager = ObjectivesManager.initialize(chain());

      expect(manager.devCompleteThrough('obj-1')).toEqual([]);
      expect(manager.getObjectiveState('obj-1')?.isActive).toBe(true);
    });
  });

  describe('decision conditions (phase 18)', () => {
    const tick = () => eventBus.emit(Events.UPDATE, 16 as Milliseconds);

    const decisionObjective = (siblingOverrides: Partial<Objective['conditions'][number]> = {}): Objective =>
      createTestObjective({
        id: 'call-it',
        conditions: [
          {
            id: 'gnss-read',
            type: 'gpsdo-gnss-locked',
            description: 'GNSS constellation observed',
            mustMaintain: false,
            ...siblingOverrides,
          },
          {
            type: 'decision',
            description: 'Fault, interference, or attack',
            params: {
              prompt: 'What is this?',
              evidence: ['gnss-read'],
              decisionOptions: [
                { label: 'Fault', correctWhen: { fact: 'equipment-fault-active', is: true } },
                { label: 'Nothing wrong', correctWhen: { fact: 'interference-active', is: false } },
              ],
            },
            mustMaintain: false,
          },
        ],
      });

    beforeEach(() => {
      DecisionManager.destroy();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
      DecisionManager.destroy();
    });

    it('registers the decision once, with evidence labels taken from the sibling descriptions', () => {
      ObjectivesManager.initialize([decisionObjective({ params: { requiresObservation: true, observationTab: 'gps-timing' } })]);
      tick();
      tick();

      const decisions = DecisionManager.getInstance();
      expect(decisions.has('call-it', 1)).toBe(true);
      expect(decisions.getEvidenceStatus('call-it', 1)).toEqual([{ id: 'gnss-read', label: 'GNSS constellation observed', ready: false }]);
    });

    it('reports evidence ready once the sibling has latched', () => {
      ObjectivesManager.initialize([decisionObjective()]);
      tick();

      expect(DecisionManager.getInstance().getEvidenceStatus('call-it', 1)).toEqual([{ id: 'gnss-read', label: 'GNSS constellation observed', ready: true }]);
    });

    it('warns and reports not-ready for an evidence id that names no sibling', () => {
      const objective = decisionObjective();
      (objective.conditions[1].params as { evidence: string[] }).evidence = ['no-such-condition'];
      ObjectivesManager.initialize([objective]);
      tick();

      expect(DecisionManager.getInstance().getEvidenceStatus('call-it', 1)).toEqual([{ id: 'no-such-condition', label: 'no-such-condition', ready: false }]);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('names no condition'));
    });

    it('stays incomplete until the decision resolves, then completes on the next update', () => {
      const manager = ObjectivesManager.initialize([decisionObjective()]);
      tick();
      expect(manager.getObjectiveState('call-it')?.isCompleted).toBe(false);

      eventBus.emit(Events.DECISION_RESOLVED, { objectiveId: 'call-it', conditionIndex: 1, totalAttempts: 1, totalPointsDeducted: 0 });
      tick();

      expect(manager.getObjectiveState('call-it')?.isCompleted).toBe(true);
    });

    it('does not register a decision that lacks a prompt or options', () => {
      const objective = decisionObjective();
      objective.conditions[1].params = { prompt: 'x' };
      ObjectivesManager.initialize([objective]);
      tick();

      expect(DecisionManager.getInstance().has('call-it', 1)).toBe(false);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('missing required params'));
    });

    it('a correct grade pauses the scenario timer and Continue resumes it, like a quiz', () => {
      const manager = ObjectivesManager.initialize([decisionObjective()], 300);
      tick();

      eventBus.emit(Events.DECISION_GRADED, {
        objectiveId: 'call-it',
        conditionIndex: 1,
        optionIndex: 1,
        correct: true,
        evidenced: true,
        missingEvidence: [],
        attempts: 1,
        pointsDeducted: 0,
      });
      expect(manager.isQuizPassed()).toBe(true);

      eventBus.emit(Events.DECISION_RESOLVED, { objectiveId: 'call-it', conditionIndex: 1, totalAttempts: 1, totalPointsDeducted: 0 });
      expect(manager.isQuizPassed()).toBe(false);
    });

    it('a wrong grade does not pause anything', () => {
      const manager = ObjectivesManager.initialize([decisionObjective()], 300);
      eventBus.emit(Events.DECISION_GRADED, {
        objectiveId: 'call-it',
        conditionIndex: 1,
        optionIndex: 0,
        correct: false,
        evidenced: true,
        missingEvidence: [],
        attempts: 1,
        pointsDeducted: 10,
      });
      expect(manager.isQuizPassed()).toBe(false);
    });
  });

  describe('activateObjective / deactivateObjective (decision consequences)', () => {
    const pair = (): Objective[] => [createTestObjective({ id: 'obj-1' }), createTestObjective({ id: 'obj-2', prerequisiteObjectiveIds: ['obj-1'] })];

    it('activates an inactive objective, bypassing prerequisites, once', () => {
      const manager = ObjectivesManager.initialize(pair());
      const activated = vi.fn();
      eventBus.on(Events.OBJECTIVE_ACTIVATED, activated);

      expect(manager.activateObjective('obj-2')).toBe(true);
      expect(manager.getObjectiveState('obj-2')?.isActive).toBe(true);
      expect(activated).toHaveBeenCalledWith(expect.objectContaining({ objectiveId: 'obj-2' }));

      expect(manager.activateObjective('obj-2')).toBe(false);
      expect(manager.activateObjective('obj-1')).toBe(false); // already active
      expect(manager.activateObjective('nope')).toBe(false);
    });

    it('deactivates an active objective, resets its conditions, and refuses otherwise', () => {
      const manager = ObjectivesManager.initialize(pair());
      manager.activateObjective('obj-2');
      const state = manager.getObjectiveState('obj-2');
      if (!state) throw new Error('missing state');
      state.conditionStates[0].isSatisfied = true;
      state.conditionStates[0].isMaintenanceComplete = true;

      expect(manager.deactivateObjective('obj-2')).toBe(true);
      expect(state.isActive).toBe(false);
      expect(state.conditionStates[0].isSatisfied).toBe(false);
      expect(state.conditionStates[0].isMaintenanceComplete).toBe(false);

      expect(manager.deactivateObjective('obj-2')).toBe(false);
      expect(manager.deactivateObjective('nope')).toBe(false);
    });
  });
});
