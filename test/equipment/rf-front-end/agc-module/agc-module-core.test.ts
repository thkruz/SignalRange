import { vi } from 'vitest';
import { AGCModuleCore, AGCState } from '../../../../src/equipment/rf-front-end/agc-module/agc-module-core';
import { AGCModuleUIHeadless } from '../../../../src/equipment/rf-front-end/agc-module/agc-module-ui-headless';
import { RFFrontEndCore } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { SignalOrigin } from '../../../../src/signal-origin';
import { FIXED_STEP_MS, SimClock } from '../../../../src/simulation/sim-clock';
import { dB, dBm, IfSignal } from '../../../../src/types';
import { stepModule } from '../../../helpers/klgs-device';

describe('AGCModuleCore', () => {
  let rfFrontEnd: RFFrontEndCore;
  let agcModule: AGCModuleUIHeadless;

  beforeEach(() => {
    document.body.innerHTML = '<div id="test-root"></div>';
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.SYNC);

    rfFrontEnd = createRFFrontEnd('test-root');
    agcModule = rfFrontEnd.agcModule as AGCModuleUIHeadless;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  describe('getDefaultState', () => {
    it('should return correct default state', () => {
      const defaultState = AGCModuleCore.getDefaultState();

      expect(defaultState.isPowered).toBe(true);
      expect(defaultState.isBypassed).toBe(false);
      expect(defaultState.targetLevel).toBe(-30);
      expect(defaultState.currentGain).toBe(0);
      expect(defaultState.inputPower).toBe(-100);
      expect(defaultState.outputPower).toBe(-100);
      expect(defaultState.attackTime).toBe(10);
      expect(defaultState.releaseTime).toBe(100);
      expect(defaultState.maxGain).toBe(30);
      expect(defaultState.minGain).toBe(-30);
    });
  });

  describe('initialization', () => {
    it('should create module with correct initial state', () => {
      expect(agcModule).toBeDefined();
      expect(agcModule.state.isPowered).toBe(true);
      expect(agcModule.state.isBypassed).toBe(false);
    });

    it('should initialize with empty output signals', () => {
      expect(agcModule.outputSignals).toEqual([]);
    });
  });

  describe('getAlarms', () => {
    it('should return empty array when bypassed', () => {
      agcModule.state.isBypassed = true;
      agcModule.state.currentGain = 30 as dB; // At max

      const alarms = agcModule.getAlarms();

      expect(alarms).toHaveLength(0);
    });

    it('should alarm when at max gain', () => {
      agcModule.state.isBypassed = false;
      agcModule.state.currentGain = 29.8 as dB;
      agcModule.state.maxGain = 30 as dB;

      const alarms = agcModule.getAlarms();

      expect(alarms).toHaveLength(1);
      expect(alarms[0]).toContain('max gain');
      expect(alarms[0]).toContain('weak signal');
    });

    it('should alarm when at min gain', () => {
      agcModule.state.isBypassed = false;
      agcModule.state.currentGain = -29.8 as dB;
      agcModule.state.minGain = -30 as dB;

      const alarms = agcModule.getAlarms();

      expect(alarms).toHaveLength(1);
      expect(alarms[0]).toContain('min gain');
      expect(alarms[0]).toContain('interference');
    });

    it('should not raise the max-gain alarm while the LNB is unpowered', () => {
      agcModule.state.isBypassed = false;
      agcModule.state.currentGain = 30 as dB;
      agcModule.state.maxGain = 30 as dB;
      rfFrontEnd.lnbModule.state.isPowered = false;
      stepModule(agcModule);

      expect(agcModule.getAlarms()).toEqual([]);
    });

    it('should return empty array when gain is within normal range', () => {
      agcModule.state.isBypassed = false;
      agcModule.state.currentGain = 0 as dB;
      agcModule.state.maxGain = 30 as dB;
      agcModule.state.minGain = -30 as dB;

      const alarms = agcModule.getAlarms();

      expect(alarms).toHaveLength(0);
    });
  });

  describe('handleBypassToggle', () => {
    it('should toggle bypass state', () => {
      expect(agcModule.state.isBypassed).toBe(false);

      agcModule.handleBypassToggle();

      expect(agcModule.state.isBypassed).toBe(true);

      agcModule.handleBypassToggle();

      expect(agcModule.state.isBypassed).toBe(false);
    });

    it('should set explicit bypass state', () => {
      agcModule.handleBypassToggle(true);

      expect(agcModule.state.isBypassed).toBe(true);

      agcModule.handleBypassToggle(false);

      expect(agcModule.state.isBypassed).toBe(false);
    });
  });

  describe('getStatus', () => {
    it('should return bypassed when bypassed', () => {
      agcModule.state.isBypassed = true;

      expect(agcModule.getStatus()).toBe('bypassed');
    });

    it('should return no-input, not at-max, with the LNB or the IF filter off (Phase 34 D7, nats-r9-s03-F2)', () => {
      agcModule.state.isBypassed = false;
      agcModule.state.currentGain = 30 as dB;
      agcModule.state.maxGain = 30 as dB;
      expect(agcModule.isInputPowered).toBe(true);

      rfFrontEnd.lnbModule.state.isPowered = false;
      expect(agcModule.isInputPowered).toBe(false);
      stepModule(agcModule);
      expect(agcModule.getStatus()).toBe('no-input');
      expect(agcModule.getAlarms()).toEqual([]);

      rfFrontEnd.lnbModule.state.isPowered = true;
      rfFrontEnd.filterModule.state.isPowered = false;
      expect(agcModule.isInputPowered).toBe(false);
      stepModule(agcModule);
      expect(agcModule.getStatus()).toBe('no-input');

      rfFrontEnd.filterModule.state.isPowered = true;
      stepModule(agcModule);
      agcModule.state.currentGain = 30 as dB;
      expect(agcModule.getStatus()).toBe('at-max');
    });

    it('should return at-max when at max gain', () => {
      agcModule.state.isBypassed = false;
      agcModule.state.currentGain = 29.8 as dB;
      agcModule.state.maxGain = 30 as dB;

      expect(agcModule.getStatus()).toBe('at-max');
    });

    it('should return at-min when at min gain', () => {
      agcModule.state.isBypassed = false;
      agcModule.state.currentGain = -29.8 as dB;
      agcModule.state.minGain = -30 as dB;

      expect(agcModule.getStatus()).toBe('at-min');
    });

    it('should return active when gain is normal', () => {
      agcModule.state.isBypassed = false;
      agcModule.state.currentGain = 0 as dB;
      agcModule.state.maxGain = 30 as dB;
      agcModule.state.minGain = -30 as dB;

      expect(agcModule.getStatus()).toBe('active');
    });
  });

  describe('sync', () => {
    it('should sync state from external source', () => {
      const newState: Partial<AGCState> = {
        targetLevel: -40 as dBm,
        attackTime: 5,
      };

      agcModule.sync(newState);

      expect(agcModule.state.targetLevel).toBe(-40);
      expect(agcModule.state.attackTime).toBe(5);
    });
  });

  describe('inputSignals getter', () => {
    it('should get signals from Notch Filter module', () => {
      const signals = agcModule.inputSignals;

      expect(Array.isArray(signals)).toBe(true);
    });
  });
});
