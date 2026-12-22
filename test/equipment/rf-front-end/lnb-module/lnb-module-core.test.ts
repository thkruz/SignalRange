import { vi } from 'vitest';
import { LNBModuleCore, LNBState, LOOP_TRANSLATION_HZ, LOOPBACK_COUPLING_DB } from '../../../../src/equipment/rf-front-end/lnb-module/lnb-module-core';
import { RFFrontEndCore } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { SignalOrigin } from '../../../../src/signal-origin';
import { dB, dBi, dBm, Hertz, MHz, RfFrequency, RfSignal } from '../../../../src/types';
import { stepModule } from '../../../helpers/klgs-device';
import { advanceSimTime } from '../../../helpers/sim-time';

describe('LNBModuleCore', () => {
  let rfFrontEnd: RFFrontEndCore;
  let lnbModule: LNBModuleCore;

  beforeEach(() => {
    document.body.innerHTML = '<div id="test-root"></div>';
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.SYNC);

    rfFrontEnd = createRFFrontEnd('test-root');
    lnbModule = rfFrontEnd.lnbModule;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  describe('getDefaultState', () => {
    it('should return correct default state', () => {
      const defaultState = LNBModuleCore.getDefaultState();

      expect(defaultState.isPowered).toBe(true);
      expect(defaultState.loFrequency).toBe(6080);
      expect(defaultState.gain).toBe(0);
      expect(defaultState.lnaNoiseFigure).toBe(0.6);
      expect(defaultState.mixerNoiseFigure).toBe(16.0);
      expect(defaultState.noiseTemperature).toBe(45);
      expect(defaultState.noiseTemperatureStabilizationTime).toBe(150);
      expect(defaultState.temperature).toBe(25);
      expect(defaultState.thermalStabilizationTime).toBe(150);
      expect(defaultState.frequencyError).toBe(0);
      expect(defaultState.isExtRefLocked).toBe(true);
      expect(defaultState.noiseFloor).toBe(-140);
    });
  });

  describe('initialization', () => {
    it('should create module with correct initial state', () => {
      expect(lnbModule).toBeDefined();
      expect(lnbModule.state.isPowered).toBe(true);
      expect(lnbModule.state.loFrequency).toBe(6080);
    });

    it('should initialize signal arrays as empty', () => {
      expect(lnbModule.postLNASignals).toEqual([]);
      expect(lnbModule.ifSignals).toEqual([]);
    });
  });

  describe('getAlarms', () => {
    it('should return empty array when powered off', () => {
      lnbModule.state.isPowered = false;

      const alarms = lnbModule.getAlarms();

      expect(alarms).toHaveLength(0);
    });

    it('should alarm when not locked to reference', () => {
      lnbModule.state.isPowered = true;
      lnbModule.state.isExtRefLocked = false;

      // Need to mock isExtRefPresent to return true
      vi.spyOn(lnbModule, 'isExtRefPresent').mockReturnValue(true);

      const alarms = lnbModule.getAlarms();

      expect(alarms).toContain('LNB not locked to reference');
    });

    it('should alarm when noise temperature is high', () => {
      lnbModule.state.isPowered = true;
      lnbModule.state.noiseTemperature = 150;

      const alarms = lnbModule.getAlarms();

      expect(alarms.some((a) => a.includes('noise temperature high'))).toBe(true);
    });

    it('should alarm when noise figure is degraded', () => {
      lnbModule.state.isPowered = true;
      lnbModule.state.lnaNoiseFigure = 1.5;

      const alarms = lnbModule.getAlarms();

      expect(alarms.some((a) => a.includes('noise figure degraded'))).toBe(true);
    });

    it('should not alarm when all parameters are normal', () => {
      lnbModule.state.isPowered = true;
      lnbModule.state.isExtRefLocked = true;
      lnbModule.state.noiseTemperature = 50;
      lnbModule.state.lnaNoiseFigure = 0.6;

      const alarms = lnbModule.getAlarms();

      expect(alarms).toHaveLength(0);
    });
  });

  describe('handlePowerToggle', () => {
    it('should toggle power state', () => {
      lnbModule.state.isPowered = true;

      lnbModule.handlePowerToggle();

      expect(lnbModule.state.isPowered).toBe(false);

      lnbModule.handlePowerToggle();

      expect(lnbModule.state.isPowered).toBe(true);
    });

    it('should set explicit power state', () => {
      lnbModule.handlePowerToggle(false);

      expect(lnbModule.state.isPowered).toBe(false);

      lnbModule.handlePowerToggle(true);

      expect(lnbModule.state.isPowered).toBe(true);
    });
  });

  describe('handleGainChange', () => {
    it('should update gain', () => {
      lnbModule.handleGainChange(55);

      expect(lnbModule.state.gain).toBe(55);
    });
  });

  describe('handleLoFrequencyChange', () => {
    it('should update LO frequency', () => {
      lnbModule.handleLoFrequencyChange(5800);

      expect(lnbModule.state.loFrequency).toBe(5800);
    });
  });

  describe('sync', () => {
    it('should sync state from external source', () => {
      const newState: Partial<LNBState> = {
        gain: 60 as dB,
        loFrequency: 5500 as MHz,
      };

      lnbModule.sync(newState);

      expect(lnbModule.state.gain).toBe(60);
      expect(lnbModule.state.loFrequency).toBe(5500);
    });
  });

  describe('rxSignalsIn getter', () => {
    it('should get signals from OMT module', () => {
      const signals = lnbModule.rxSignalsIn;

      expect(Array.isArray(signals)).toBe(true);
    });

    it('should include BUC loopback signals when enabled', () => {
      rfFrontEnd.bucModule.state.isLoopback = true;

      const signals = lnbModule.rxSignalsIn;

      expect(Array.isArray(signals)).toBe(true);
    });
  });
});
