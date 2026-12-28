import { vi } from 'vitest';
import { GPSDOModuleCore } from '../../../../src/equipment/rf-front-end/gpsdo-module/gpsdo-module-core';
import { defaultGpsdoState, GPSDOState } from '../../../../src/equipment/rf-front-end/gpsdo-module/gpsdo-state';
import { ReferenceDisturbances } from '../../../../src/equipment/rf-front-end/gpsdo-module/reference-disturbance';
import { RFFrontEndCore } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { FIXED_STEP_MS } from '../../../../src/simulation/sim-clock';
import { stepModule, withKlgsDevice } from '../../../helpers/klgs-device';
import { advanceSimTime } from '../../../helpers/sim-time';

// Mock SimulationManager
vi.mock('../../../../src/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: vi.fn(() => ({
      isDeveloperMode: false,
    })),
  },
}));

// Mock HTMLMediaElement.prototype.play for jsdom compatibility
Object.defineProperty(HTMLMediaElement.prototype, 'play', {
  configurable: true,
  value: vi.fn().mockResolvedValue(undefined),
});

// Concrete test implementation of abstract GPSDOModuleCore
class TestGPSDOModule extends GPSDOModuleCore {
  constructor(state: GPSDOState, rfFrontEnd: RFFrontEndCore, unit: number = 1) {
    super(state, withKlgsDevice(rfFrontEnd, { gpsdo: state }), unit);
  }

  protected initializeDom(parentId: string): HTMLElement {
    const el = document.createElement('div');
    el.id = this.uniqueId;
    document.getElementById(parentId)?.appendChild(el);
    return el;
  }

  addEventListeners(): void {
    // No-op for test
  }

  protected syncDomWithState_(): void {
    // No-op for test
  }
}

// Mock RFFrontEndCore
function createMockRfFrontEnd(): RFFrontEndCore {
  return withKlgsDevice({
    gpsdoModule: {
      get10MhzOutput: () => ({ isPresent: true, isWarmedUp: true }),
    },
    state: {
      teamId: 1,
      serverId: 1,
    },
  } as unknown as RFFrontEndCore);
}

describe('GPSDOModuleCore', () => {
  let gpsdoModule: TestGPSDOModule;
  let mockRfFrontEnd: RFFrontEndCore;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();

    document.body.innerHTML = '<div id="test-root"></div>';

    // Clear event bus listeners
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.DRAW);
    EventBus.getInstance().clear(Events.SYNC);

    mockRfFrontEnd = createMockRfFrontEnd();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('a false GNSS signal', () => {
    afterEach(() => ReferenceDisturbances.clear());

    it('is not visible in the accuracy that the unit reports, only in the real accuracy', () => {
      ReferenceDisturbances.register(() => ({ timeOffsetUs: 380, fractionalFrequencyError: 2e-6 }));
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);
      for (let i = 0; i < 400; i++) {
        advanceSimTime(FIXED_STEP_MS);
        stepModule(gpsdoModule);
      }

      expect(gpsdoModule.state.utcAccuracy).toBeGreaterThan(100_000);
      expect(gpsdoModule.reportedUtcAccuracyNs).toBe(30);
      expect(gpsdoModule.state.frequencyAccuracy).toBeGreaterThan(1000);
      expect(gpsdoModule.reportedFrequencyAccuracy).toBeLessThan(5);
    });
  });

  describe('applyTimeSkip', () => {
    it('adds the skipped time to the holdover timer, also when it comes in parts of a second', () => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState, isInHoldover: true, isLocked: false, holdoverDuration: 40 } as GPSDOState, mockRfFrontEnd, 1);
      for (let i = 0; i < 100; i++) gpsdoModule.applyTimeSkip(3500);

      expect(gpsdoModule.state.holdoverDuration).toBe(390);
    });

    it('leaves a unit without power alone', () => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState, isPowered: false, isLocked: false, isInHoldover: false } as GPSDOState, mockRfFrontEnd, 1);
      const before = gpsdoModule.state.operatingHours;
      gpsdoModule.applyTimeSkip(60_000);

      expect(gpsdoModule.state.operatingHours).toBe(before);
    });
  });

  describe('constructor', () => {
    it('should create instance with default state', () => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);

      expect(gpsdoModule).toBeInstanceOf(GPSDOModuleCore);
      expect(gpsdoModule.state.isPowered).toBe(true);
      expect(gpsdoModule.state.isLocked).toBe(true);
    });

    it('should merge provided state with defaults', () => {
      const customState: Partial<GPSDOState> = {
        isPowered: false,
        temperature: 50,
        satelliteCount: 5,
      };

      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState, ...customState } as GPSDOState, mockRfFrontEnd, 1);

      expect(gpsdoModule.state.isPowered).toBe(false);
      expect(gpsdoModule.state.temperature).toBe(50);
      expect(gpsdoModule.state.satelliteCount).toBe(5);
      expect(gpsdoModule.state.constellation).toBe('GPS'); // from defaults
    });
  });

  describe('handlePowerToggle()', () => {
    beforeEach(() => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);
    });

    it('should reset to warmup state when powered on', () => {
      gpsdoModule.state.isPowered = false;
      gpsdoModule.state.temperature = 25;

      gpsdoModule.handlePowerToggle(true);

      expect(gpsdoModule.state.isPowered).toBe(true);
      expect(gpsdoModule.state.isLocked).toBe(false);
      expect(gpsdoModule.state.lockDuration).toBe(0);
      expect(gpsdoModule.state.isInHoldover).toBe(false);
      expect(gpsdoModule.state.warmupTimeRemaining).toBeGreaterThan(0);
    });

    it('should reset state when powered off', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.isLocked = true;
      gpsdoModule.state.gnssSignalPresent = true;
      gpsdoModule.state.satelliteCount = 8;
      gpsdoModule.state.lockDuration = 1000;

      gpsdoModule.handlePowerToggle(false);

      expect(gpsdoModule.state.isPowered).toBe(false);
      expect(gpsdoModule.state.isLocked).toBe(false);
      expect(gpsdoModule.state.isInHoldover).toBe(false);
      expect(gpsdoModule.state.gnssSignalPresent).toBe(false);
      expect(gpsdoModule.state.satelliteCount).toBe(0);
      expect(gpsdoModule.state.lockDuration).toBe(0);
    });
  });

  describe('handleGnssToggle()', () => {
    beforeEach(() => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState, isPowered: true, warmupTimeRemaining: 0 }, mockRfFrontEnd, 1);
    });

    it('should set acquiring state when enabling GNSS', () => {
      gpsdoModule.state.isGnssSwitchUp = false;

      const callback = vi.fn();
      gpsdoModule.handleGnssToggle(true, callback);

      expect(gpsdoModule.state.isGnssSwitchUp).toBe(true);
      expect(gpsdoModule.state.isGnssAcquiringLock).toBe(true);
      expect(gpsdoModule.state.gnssSignalPresent).toBe(false);
    });
  });

  describe('getAlarms()', () => {
    beforeEach(() => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);
    });

    it('should return empty array when powered off', () => {
      gpsdoModule.state.isPowered = false;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms).toEqual([]);
    });

    it('should alarm when not locked after warmup', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.isLocked = false;
      gpsdoModule.state.warmupTimeRemaining = 0;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms).toContain('GPSDO not locked');
    });

    it('should not alarm when still warming up', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.isLocked = false;
      gpsdoModule.state.warmupTimeRemaining = 100;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms).not.toContain('GPSDO not locked');
    });

    it('should alarm when GNSS signal lost', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.gnssSignalPresent = false;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms).toContain('GNSS signal lost');
    });

    it('should alarm when in holdover', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.isInHoldover = true;
      gpsdoModule.state.holdoverError = 5;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms.some((a) => a.includes('GPSDO in holdover'))).toBe(true);
    });

    it('should alarm when holdover error approaches limit', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.holdoverError = 35;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms.some((a) => a.includes('approaching limit'))).toBe(true);
    });

    it('should alarm when temperature out of range (high)', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.temperature = 80;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms.some((a) => a.includes('oven temperature out of range'))).toBe(true);
    });

    it('should alarm when temperature out of range (low)', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.temperature = 60;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms.some((a) => a.includes('oven temperature out of range'))).toBe(true);
    });

    it('should alarm when self-test failed', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.selfTestPassed = false;

      const alarms = gpsdoModule.getAlarms();

      expect(alarms).toContain('GPSDO self-test failed');
    });
  });

  describe('get10MhzOutput()', () => {
    beforeEach(() => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);
    });

    it('should return present when powered', () => {
      gpsdoModule.state.isPowered = true;

      const result = gpsdoModule.get10MhzOutput();

      expect(result.isPresent).toBe(true);
    });

    it('should return not present when powered off', () => {
      gpsdoModule.state.isPowered = false;

      const result = gpsdoModule.get10MhzOutput();

      expect(result.isPresent).toBe(false);
    });

    it('should return warmed up when no warmup remaining', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.warmupTimeRemaining = 0;

      const result = gpsdoModule.get10MhzOutput();

      expect(result.isWarmedUp).toBe(true);
    });

    it('should return not warmed up when warmup remaining', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.warmupTimeRemaining = 100;

      const result = gpsdoModule.get10MhzOutput();

      expect(result.isWarmedUp).toBe(false);
    });
  });

  describe('getReferenceStatus()', () => {
    beforeEach(() => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);
    });

    it('should return complete reference status', () => {
      gpsdoModule.state.isPowered = true;
      gpsdoModule.state.isLocked = true;
      gpsdoModule.state.warmupTimeRemaining = 0;
      gpsdoModule.state.frequencyAccuracy = 2;
      gpsdoModule.state.phaseNoise = -127;

      const result = gpsdoModule.getReferenceStatus();

      expect(result.isPresent).toBe(true);
      expect(result.isLocked).toBe(true);
      expect(result.accuracy).toBeCloseTo(2e-11, 15);
      expect(result.phaseNoise).toBe(-127);
    });
  });

  describe('LED status methods', () => {
    beforeEach(() => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);
    });

    describe('getLockLedStatus_()', () => {
      it('should return led-off when not powered', () => {
        gpsdoModule.state.isPowered = false;

        expect(gpsdoModule.getLockLedStatus_()).toBe('led-off');
      });

      it('should return led-red when not locked and not acquiring', () => {
        gpsdoModule.state.isPowered = true;
        gpsdoModule.state.isLocked = false;
        gpsdoModule.state.isGnssAcquiringLock = false;

        expect(gpsdoModule.getLockLedStatus_()).toBe('led-red');
      });

      it('should return led-amber when acquiring lock', () => {
        gpsdoModule.state.isPowered = true;
        gpsdoModule.state.isGnssAcquiringLock = true;

        expect(gpsdoModule.getLockLedStatus_()).toBe('led-amber');
      });

      it('should return led-green when locked', () => {
        gpsdoModule.state.isPowered = true;
        gpsdoModule.state.isLocked = true;
        gpsdoModule.state.isGnssAcquiringLock = false;

        expect(gpsdoModule.getLockLedStatus_()).toBe('led-green');
      });
    });

    describe('getGnssLedStatus_()', () => {
      it('should return led-off when not powered', () => {
        gpsdoModule.state.isPowered = false;

        expect(gpsdoModule.getGnssLedStatus_()).toBe('led-off');
      });

      it('should return led-red when no GNSS signal', () => {
        gpsdoModule.state.isPowered = true;
        gpsdoModule.state.gnssSignalPresent = false;

        expect(gpsdoModule.getGnssLedStatus_()).toBe('led-red');
      });

      it('should return led-amber when satellite count < 4', () => {
        gpsdoModule.state.isPowered = true;
        gpsdoModule.state.gnssSignalPresent = true;
        gpsdoModule.state.satelliteCount = 3;

        expect(gpsdoModule.getGnssLedStatus_()).toBe('led-amber');
      });

      it('should return led-green when satellite count >= 4', () => {
        gpsdoModule.state.isPowered = true;
        gpsdoModule.state.gnssSignalPresent = true;
        gpsdoModule.state.satelliteCount = 8;

        expect(gpsdoModule.getGnssLedStatus_()).toBe('led-green');
      });
    });

    describe('getWarmupLedStatus_()', () => {
      it('should return led-off when not powered', () => {
        gpsdoModule.state.isPowered = false;

        expect(gpsdoModule.getWarmupLedStatus_()).toBe('led-off');
      });

      it('should return led-amber when warming up', () => {
        gpsdoModule.state.isPowered = true;
        gpsdoModule.state.warmupTimeRemaining = 100;

        expect(gpsdoModule.getWarmupLedStatus_()).toBe('led-amber');
      });

      it('should return led-green when warmed up', () => {
        gpsdoModule.state.isPowered = true;
        gpsdoModule.state.warmupTimeRemaining = 0;

        expect(gpsdoModule.getWarmupLedStatus_()).toBe('led-green');
      });
    });
  });

  describe('formatWarmupTime_()', () => {
    beforeEach(() => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);
    });

    it('should return READY when no warmup remaining', () => {
      gpsdoModule.state.warmupTimeRemaining = 0;

      expect(gpsdoModule.formatWarmupTime_()).toBe('READY');
    });

    it('should format minutes and seconds', () => {
      gpsdoModule.state.warmupTimeRemaining = 125; // 2:05

      expect(gpsdoModule.formatWarmupTime_()).toBe('2:05');
    });

    it('should pad seconds with leading zero', () => {
      gpsdoModule.state.warmupTimeRemaining = 65; // 1:05

      expect(gpsdoModule.formatWarmupTime_()).toBe('1:05');
    });

    it('should handle just seconds', () => {
      gpsdoModule.state.warmupTimeRemaining = 45; // 0:45

      expect(gpsdoModule.formatWarmupTime_()).toBe('0:45');
    });
  });

  describe('sync()', () => {
    beforeEach(() => {
      gpsdoModule = new TestGPSDOModule({ ...defaultGpsdoState }, mockRfFrontEnd, 1);
    });

    it('should merge partial state', () => {
      const newState: Partial<GPSDOState> = {
        temperature: 65,
        satelliteCount: 10,
      };

      gpsdoModule.sync(newState);

      expect(gpsdoModule.state.temperature).toBe(65);
      expect(gpsdoModule.state.satelliteCount).toBe(10);
      // Other properties should remain unchanged
      expect(gpsdoModule.state.isPowered).toBe(true);
    });
  });
});

/** Steps the reference through `ms` of run time */
function run(module: TestGPSDOModule, ms: number): void {
  for (let step = 0; step < Math.round(ms / FIXED_STEP_MS); step++) {
    advanceSimTime(FIXED_STEP_MS);
    stepModule(module);
  }
}

describe('GPSDOModuleCore staged GNSS outage (phase 16 E3)', () => {
  let gpsdoModule: TestGPSDOModule;

  beforeEach(() => {
    vi.useFakeTimers();
    gpsdoModule = new TestGPSDOModule(
      { ...defaultGpsdoState, isPowered: true, isLocked: true, isGnssSwitchUp: true, warmupTimeRemaining: 0, satelliteCount: 9 },
      createMockRfFrontEnd(),
      1
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('losing the signal with the switch up puts a locked reference into holdover with zero satellites', () => {
    gpsdoModule.setGnssSignalPresent(false);

    expect(gpsdoModule.isGnssOutage).toBe(true);
    expect(gpsdoModule.state.gnssSignalPresent).toBe(false);
    expect(gpsdoModule.state.satelliteCount).toBe(0);
    expect(gpsdoModule.state.isInHoldover).toBe(true);
    expect(gpsdoModule.state.isGnssSwitchUp).toBe(true);

    run(gpsdoModule, 3000);
    expect(gpsdoModule.state.holdoverDuration).toBe(3);
  });

  it('cycling the switch during an outage does not conjure a signal', () => {
    gpsdoModule.setGnssSignalPresent(false);
    const callback = vi.fn();

    gpsdoModule.handleGnssToggle(false, callback);
    gpsdoModule.handleGnssToggle(true, callback);
    run(gpsdoModule, 5000);

    expect(callback).toHaveBeenCalled();
    expect(gpsdoModule.state.gnssSignalPresent).toBe(false);
    expect(gpsdoModule.state.satelliteCount).toBe(0);
    expect(gpsdoModule.state.isInHoldover).toBe(true);
  });

  it('re-locks and leaves holdover when the signal returns with the switch up', () => {
    gpsdoModule.setGnssSignalPresent(false);
    run(gpsdoModule, 10_000);

    gpsdoModule.setGnssSignalPresent(true);

    expect(gpsdoModule.isGnssOutage).toBe(false);
    expect(gpsdoModule.state.gnssSignalPresent).toBe(true);
    expect(gpsdoModule.state.isInHoldover).toBe(false);
    expect(gpsdoModule.state.holdoverError).toBe(0);
    expect(gpsdoModule.state.satelliteCount).toBeGreaterThanOrEqual(4);
    expect(gpsdoModule.state.isLocked).toBe(true);
  });

  it('a returning signal does nothing for a switch left down until the operator raises it', () => {
    gpsdoModule.setGnssSignalPresent(false);
    gpsdoModule.handleGnssToggle(false, vi.fn());

    gpsdoModule.setGnssSignalPresent(true);
    expect(gpsdoModule.state.gnssSignalPresent).toBe(false);
    expect(gpsdoModule.state.isInHoldover).toBe(true);

    gpsdoModule.handleGnssToggle(true, vi.fn());
    run(gpsdoModule, 5000);
    expect(gpsdoModule.state.gnssSignalPresent).toBe(true);
    expect(gpsdoModule.state.isInHoldover).toBe(false);
  });
});
