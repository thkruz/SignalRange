import { vi } from 'vitest';
import { BUCModuleCore, BUCState } from '../../../../src/equipment/rf-front-end/buc-module/buc-module-core';
import { RFFrontEndCore } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { SignalOrigin } from '../../../../src/signal-origin';
import { SimClock } from '../../../../src/simulation/sim-clock';
import type { dB, dBm, Hertz, IfSignal, MHz, RfSignal } from '../../../../src/types';
import { stepModule, withKlgsDevice } from '../../../helpers/klgs-device';
import { advanceSimTime } from '../../../helpers/sim-time';

// Mock HTMLMediaElement.prototype.play for jsdom compatibility
Object.defineProperty(HTMLMediaElement.prototype, 'play', {
  configurable: true,
  value: vi.fn().mockResolvedValue(undefined),
});

// Concrete test implementation of abstract BUCModuleCore
class TestBUCModule extends BUCModuleCore {
  constructor(state: BUCState, rfFrontEnd: RFFrontEndCore, unit: number = 1) {
    super(state, withKlgsDevice(rfFrontEnd, { buc: state }), unit);
    // The mock front end has no update pass, so the harness stands in for it: one update() per UPDATE
    EventBus.getInstance().on(Events.UPDATE, () => stepModule(this));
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

  // Expose protected method for testing
  public testGetLoopbackLedStatus(): string {
    return this.getLoopbackLedStatus();
  }
}

// Mock transmitter with modem
function createMockTransmitter(modems: any[] = []): any {
  return {
    state: {
      modems:
        modems.length > 0
          ? modems
          : [
              {
                isTransmitting: true,
                isFaulted: false,
                isLoopback: false,
                ifSignal: {
                  frequency: 500e6,
                  bandwidth: 36e6,
                  power: -10 as dBm,
                  origin: SignalOrigin.TRANSMITTER,
                } as IfSignal,
              },
            ],
    },
    isModemInIntermittentDropout: () => false, // Mock method - no dropout
  };
}

// Mock RFFrontEndCore
function createMockRfFrontEnd(gpsdoOverrides: { isPresent?: boolean; isWarmedUp?: boolean } = {}, transmitters?: any[]): RFFrontEndCore {
  // If transmitters is explicitly undefined, use default; if explicitly empty array, use empty
  const txList = transmitters === undefined ? [createMockTransmitter()] : transmitters;
  return {
    gpsdoModule: {
      get10MhzOutput: () => ({
        isPresent: gpsdoOverrides.isPresent ?? true,
        isWarmedUp: gpsdoOverrides.isWarmedUp ?? true,
      }),
      fractionalFrequencyError: () => 0,
    },
    cableLossDb: () => 0,
    transmitters: txList,
    state: {
      teamId: 1,
      serverId: 1,
    },
  } as unknown as RFFrontEndCore;
}

describe('BUCModuleCore', () => {
  let bucModule: TestBUCModule;
  let mockRfFrontEnd: RFFrontEndCore;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    document.body.innerHTML = '<div id="test-root"></div>';

    // Clear event bus listeners
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.DRAW);
    EventBus.getInstance().clear(Events.SYNC);

    mockRfFrontEnd = createMockRfFrontEnd();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  describe('getDefaultState()', () => {
    it('should return correct default values', () => {
      const defaults = BUCModuleCore.getDefaultState();

      // Operational State
      expect(defaults.isPowered).toBe(true);
      expect(defaults.isMuted).toBe(false);
      expect(defaults.isLoopback).toBe(false);
      expect(defaults.temperature).toBe(25);
      expect(defaults.currentDraw).toBe(0);

      // Frequency Translation
      expect(defaults.loFrequency).toBe(6425);
      expect(defaults.isExtRefLocked).toBe(true);
      expect(defaults.frequencyError).toBe(0);
      expect(defaults.phaseLockRange).toBe(10000);

      // Output Filter
      expect(defaults.filterLowHz).toBe(5.925e9);
      expect(defaults.filterHighHz).toBe(6.425e9);
      expect(defaults.filterRejectionDb).toBe(-60);

      // Gain & Power
      expect(defaults.gain).toBe(0);
      expect(defaults.outputPower).toBe(-10);
      expect(defaults.saturationPower).toBe(15);
      expect(defaults.gainFlatness).toBe(0.5);

      // Signal Quality
      expect(defaults.groupDelay).toBe(3);
      expect(defaults.phaseNoise).toBe(-100);
      expect(defaults.spuriousOutputs).toEqual([]);
      expect(defaults.noiseFloor).toBe(-140);
    });
  });

  describe('constructor', () => {
    it('should create instance with default state', () => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

      expect(bucModule).toBeInstanceOf(BUCModuleCore);
      expect(bucModule.state.isPowered).toBe(true);
      expect(bucModule.state.loFrequency).toBe(6425);
    });

    it('should merge provided state with defaults', () => {
      const customState: BUCState = {
        ...BUCModuleCore.getDefaultState(),
        isPowered: false,
        gain: 20 as dB,
        loFrequency: 6500 as MHz,
      };

      bucModule = new TestBUCModule(customState, mockRfFrontEnd, 1);

      expect(bucModule.state.isPowered).toBe(false);
      expect(bucModule.state.gain).toBe(20);
      expect(bucModule.state.loFrequency).toBe(6500);
      expect(bucModule.state.saturationPower).toBe(15); // from defaults
    });

    it('should generate correct uniqueId', () => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 2);

      expect((bucModule as any).uniqueId).toBe('rf-fe-buc-2');
    });

    it('should initialize with empty output signals', () => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

      expect(bucModule.outputSignals).toEqual([]);
    });
  });

  describe('update()', () => {
    beforeEach(() => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);
    });

    describe('signal processing', () => {
      it('should not process signals from faulted modems', () => {
        const faultedTransmitter = createMockTransmitter([
          {
            isTransmitting: true,
            isFaulted: true,
            isLoopback: false,
            ifSignal: {
              frequency: 500e6,
              bandwidth: 36e6,
              power: -10 as dBm,
              origin: SignalOrigin.TRANSMITTER,
            } as IfSignal,
          },
        ]);

        mockRfFrontEnd = createMockRfFrontEnd({}, [faultedTransmitter]);
        bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

        stepModule(bucModule);

        expect(bucModule.outputSignals.length).toBe(0);
      });

      it('should not process signals from loopback modems', () => {
        const loopbackTransmitter = createMockTransmitter([
          {
            isTransmitting: true,
            isFaulted: false,
            isLoopback: true,
            ifSignal: {
              frequency: 500e6,
              bandwidth: 36e6,
              power: -10 as dBm,
              origin: SignalOrigin.TRANSMITTER,
            } as IfSignal,
          },
        ]);

        mockRfFrontEnd = createMockRfFrontEnd({}, [loopbackTransmitter]);
        bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

        stepModule(bucModule);

        expect(bucModule.outputSignals.length).toBe(0);
      });

      it('should not process signals from non-transmitting modems', () => {
        const nonTxTransmitter = createMockTransmitter([
          {
            isTransmitting: false,
            isFaulted: false,
            isLoopback: false,
            ifSignal: {
              frequency: 500e6,
              bandwidth: 36e6,
              power: -10 as dBm,
              origin: SignalOrigin.TRANSMITTER,
            } as IfSignal,
          },
        ]);

        mockRfFrontEnd = createMockRfFrontEnd({}, [nonTxTransmitter]);
        bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

        stepModule(bucModule);

        expect(bucModule.outputSignals.length).toBe(0);
      });
    });
  });

  describe('getAlarms()', () => {
    beforeEach(() => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);
    });

    it('should return empty array when no alarms', () => {
      bucModule.state.isPowered = true;
      bucModule.state.isExtRefLocked = true;
      bucModule.state.frequencyError = 0;
      bucModule.state.outputPower = 0 as dBm;
      bucModule.state.temperature = 30;
      bucModule.state.currentDraw = 1;
      bucModule.state.phaseNoise = -100;

      const alarms = bucModule.getAlarms();

      expect(alarms).toEqual([]);
    });

    it('should return empty array when not powered', () => {
      bucModule.state.isPowered = false;
      bucModule.state.isExtRefLocked = false;
      bucModule.state.temperature = 100;

      const alarms = bucModule.getAlarms();

      expect(alarms).toEqual([]);
    });

    it('should return frequency error alarm when error > 50kHz', () => {
      bucModule.state.isPowered = true;
      bucModule.state.isExtRefLocked = false;
      bucModule.state.frequencyError = 60000; // 60 kHz

      const alarms = bucModule.getAlarms();

      expect(alarms.some((a) => a.includes('frequency error'))).toBe(true);
      expect(alarms.some((a) => a.includes('60.0 kHz'))).toBe(true);
    });

    it('should return over-temperature alarm when > 70°C', () => {
      bucModule.state.isPowered = true;
      bucModule.state.temperature = 75;

      const alarms = bucModule.getAlarms();

      expect(alarms.some((a) => a.includes('over-temperature'))).toBe(true);
      expect(alarms.some((a) => a.includes('75.0'))).toBe(true);
    });

    it('should return high current alarm when > 4.5A', () => {
      bucModule.state.isPowered = true;
      bucModule.state.currentDraw = 5.0;

      const alarms = bucModule.getAlarms();

      expect(alarms.some((a) => a.includes('high current'))).toBe(true);
      expect(alarms.some((a) => a.includes('5.00 A'))).toBe(true);
    });

    it('should return phase noise alarm when degraded and unlocked', () => {
      bucModule.state.isPowered = true;
      bucModule.state.isExtRefLocked = false;
      bucModule.state.phaseNoise = -80; // Above -85 dBc/Hz

      const alarms = bucModule.getAlarms();

      expect(alarms).toContain('BUC phase noise degraded (unlocked)');
    });

    it('should not return phase noise alarm when locked', () => {
      bucModule.state.isPowered = true;
      bucModule.state.isExtRefLocked = true;
      bucModule.state.phaseNoise = -80;

      const alarms = bucModule.getAlarms();

      expect(alarms).not.toContain('BUC phase noise degraded (unlocked)');
    });

    it('should return multiple alarms when multiple conditions met', () => {
      bucModule.state.isPowered = true;
      bucModule.state.isExtRefLocked = false;
      bucModule.state.temperature = 80;
      bucModule.state.currentDraw = 5;

      const alarms = bucModule.getAlarms();

      expect(alarms.length).toBeGreaterThan(1);
    });
  });

  describe('getActiveInjectionMode()', () => {
    beforeEach(() => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);
    });

    it('should return "no-input" when no modem drives the IF (not "out of band"; phase 27)', () => {
      mockRfFrontEnd = createMockRfFrontEnd({}, []);
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

      expect(bucModule.getActiveInjectionMode()).toBe('no-input');
    });
  });

  describe('handler methods', () => {
    beforeEach(() => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);
    });

    describe('handlePowerToggle()', () => {
      it('should set power state', () => {
        bucModule.handlePowerToggle(false);
        expect(bucModule.state.isPowered).toBe(false);

        bucModule.handlePowerToggle(true);
        expect(bucModule.state.isPowered).toBe(true);
      });

      it('should not change state when undefined', () => {
        bucModule.state.isPowered = true;
        bucModule.handlePowerToggle(undefined);
        expect(bucModule.state.isPowered).toBe(true);
      });
    });

    describe('handleGainChange()', () => {
      it('should update gain', () => {
        bucModule.handleGainChange(25);
        expect(bucModule.state.gain).toBe(25);
      });
    });

    describe('handleMuteToggle()', () => {
      it('should toggle mute state', () => {
        bucModule.handleMuteToggle(true);
        expect(bucModule.state.isMuted).toBe(true);

        bucModule.handleMuteToggle(false);
        expect(bucModule.state.isMuted).toBe(false);
      });
    });

    describe('handleLoFrequencyChange()', () => {
      it('should update LO frequency', () => {
        bucModule.handleLoFrequencyChange(6500);
        expect(bucModule.state.loFrequency).toBe(6500);
      });
    });

    describe('handleLoopbackToggle()', () => {
      it('should toggle loopback state', () => {
        bucModule.handleLoopbackToggle(true);
        expect(bucModule.state.isLoopback).toBe(true);

        bucModule.handleLoopbackToggle(false);
        expect(bucModule.state.isLoopback).toBe(false);
      });
    });
  });

  describe('getLoopbackLedStatus()', () => {
    beforeEach(() => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);
    });

    it('should return led-blue when in loopback', () => {
      bucModule.state.isLoopback = true;
      expect(bucModule.testGetLoopbackLedStatus()).toBe('led-blue');
    });

    it('should return led-off when not in loopback', () => {
      bucModule.state.isLoopback = false;
      expect(bucModule.testGetLoopbackLedStatus()).toBe('led-off');
    });
  });

  describe('inputSignals getter', () => {
    it('should return empty array when no transmitters', () => {
      mockRfFrontEnd = createMockRfFrontEnd({}, []);
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

      expect(bucModule.inputSignals).toEqual([]);
    });

    it('should return IF signals from transmitting modems', () => {
      const tx = createMockTransmitter();
      mockRfFrontEnd = createMockRfFrontEnd({}, [tx]);
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

      const inputs = bucModule.inputSignals;
      expect(inputs.length).toBe(1);
      expect(inputs[0].frequency).toBe(500e6);
    });

    it('should aggregate signals from multiple transmitters', () => {
      const tx1 = createMockTransmitter();
      const tx2 = createMockTransmitter([
        {
          isTransmitting: true,
          isFaulted: false,
          isLoopback: false,
          ifSignal: {
            frequency: 600e6,
            bandwidth: 36e6,
            power: -10 as dBm,
            origin: SignalOrigin.TRANSMITTER,
          } as IfSignal,
        },
      ]);

      mockRfFrontEnd = createMockRfFrontEnd({}, [tx1, tx2]);
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);

      const inputs = bucModule.inputSignals;
      expect(inputs.length).toBe(2);
    });
  });

  describe('sync()', () => {
    beforeEach(() => {
      bucModule = new TestBUCModule(BUCModuleCore.getDefaultState(), mockRfFrontEnd, 1);
    });

    it('should merge partial state', () => {
      const newState: Partial<BUCState> = {
        temperature: 50,
        gain: 25 as dB,
      };

      bucModule.sync(newState);

      expect(bucModule.state.temperature).toBe(50);
      expect(bucModule.state.gain).toBe(25);
      expect(bucModule.state.isPowered).toBe(true); // unchanged
    });
  });
});
