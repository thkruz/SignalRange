import { vi } from 'vitest';
import { DEFAULT_NOTCH, NotchFilterModuleCore, NotchFilterState } from '../../../../src/equipment/rf-front-end/notch-filter-module/notch-filter-module-core';
import { NotchFilterModuleUIHeadless } from '../../../../src/equipment/rf-front-end/notch-filter-module/notch-filter-module-ui-headless';
import { RFFrontEndCore } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { SignalOrigin } from '../../../../src/signal-origin';
import { dBm, IfSignal, MHz } from '../../../../src/types';
import { stepModule } from '../../../helpers/klgs-device';

describe('NotchFilterModuleCore', () => {
  let rfFrontEnd: RFFrontEndCore;
  let notchFilterModule: NotchFilterModuleUIHeadless;

  beforeEach(() => {
    document.body.innerHTML = '<div id="test-root"></div>';
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.SYNC);

    rfFrontEnd = createRFFrontEnd('test-root');
    notchFilterModule = rfFrontEnd.notchFilterModule as NotchFilterModuleUIHeadless;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  describe('DEFAULT_NOTCH', () => {
    it('should have correct default values', () => {
      expect(DEFAULT_NOTCH.centerFrequency).toBe(1500);
      expect(DEFAULT_NOTCH.bandwidth).toBe(1);
      expect(DEFAULT_NOTCH.depth).toBe(20);
      expect(DEFAULT_NOTCH.enabled).toBe(false);
    });
  });

  describe('getDefaultState', () => {
    it('should return correct default state', () => {
      const defaultState = NotchFilterModuleCore.getDefaultState();

      expect(defaultState.isPowered).toBe(true);
      expect(defaultState.notches).toHaveLength(3);
    });

    it('should have three notches with different center frequencies', () => {
      const defaultState = NotchFilterModuleCore.getDefaultState();

      expect(defaultState.notches[0].centerFrequency).toBe(1200);
      expect(defaultState.notches[1].centerFrequency).toBe(1500);
      expect(defaultState.notches[2].centerFrequency).toBe(1800);
    });

    it('should have all notches disabled by default', () => {
      const defaultState = NotchFilterModuleCore.getDefaultState();

      expect(defaultState.notches[0].enabled).toBe(false);
      expect(defaultState.notches[1].enabled).toBe(false);
      expect(defaultState.notches[2].enabled).toBe(false);
    });
  });

  describe('initialization', () => {
    it('should create module with correct initial state', () => {
      expect(notchFilterModule).toBeDefined();
      expect(notchFilterModule.state.isPowered).toBe(true);
      expect(notchFilterModule.state.notches).toHaveLength(3);
    });

    it('should initialize with empty output signals', () => {
      expect(notchFilterModule.outputSignals).toEqual([]);
    });
  });

  describe('getAlarms', () => {
    it('should return empty array when no notches overlap', () => {
      notchFilterModule.state.notches[0].enabled = true;
      notchFilterModule.state.notches[0].centerFrequency = 1200 as MHz;
      notchFilterModule.state.notches[0].bandwidth = 10 as MHz;

      notchFilterModule.state.notches[1].enabled = true;
      notchFilterModule.state.notches[1].centerFrequency = 1500 as MHz;
      notchFilterModule.state.notches[1].bandwidth = 10 as MHz;

      const alarms = notchFilterModule.getAlarms();

      expect(alarms).toHaveLength(0);
    });

    it('should return alarm when two notches overlap', () => {
      notchFilterModule.state.notches[0].enabled = true;
      notchFilterModule.state.notches[0].centerFrequency = 1200 as MHz;
      notchFilterModule.state.notches[0].bandwidth = 100 as MHz;

      notchFilterModule.state.notches[1].enabled = true;
      notchFilterModule.state.notches[1].centerFrequency = 1250 as MHz;
      notchFilterModule.state.notches[1].bandwidth = 100 as MHz;

      const alarms = notchFilterModule.getAlarms();

      expect(alarms).toHaveLength(1);
      expect(alarms[0]).toBe('Notch 1 and 2 overlap');
    });
  });

  describe('handleNotchChange', () => {
    it('should update specific notch configuration', () => {
      notchFilterModule.handleNotchChange(0, {
        centerFrequency: 1100 as MHz,
        depth: 30,
      });

      expect(notchFilterModule.state.notches[0].centerFrequency).toBe(1100);
      expect(notchFilterModule.state.notches[0].depth).toBe(30);
    });

    it('should enable a notch', () => {
      notchFilterModule.handleNotchChange(1, { enabled: true });

      expect(notchFilterModule.state.notches[1].enabled).toBe(true);
    });

    it('should ignore invalid notch index', () => {
      const originalNotches = JSON.parse(JSON.stringify(notchFilterModule.state.notches));

      notchFilterModule.handleNotchChange(-1, { enabled: true });
      notchFilterModule.handleNotchChange(3, { enabled: true });

      expect(notchFilterModule.state.notches).toEqual(originalNotches);
    });

    it('should update bandwidth', () => {
      notchFilterModule.handleNotchChange(2, { bandwidth: 5 as MHz });

      expect(notchFilterModule.state.notches[2].bandwidth).toBe(5);
    });

    it('reports a configure / enable as an Ops Log action, and an unchanged apply as nothing (nats-r5-s05-F2)', () => {
      const messages: string[] = [];
      const listener = (data: { message: string }) => messages.push(data.message);
      EventBus.getInstance().on(Events.EQUIPMENT_ACTION, listener);

      notchFilterModule.handleNotchChange(0, { centerFrequency: 1515 as MHz, bandwidth: 1 as MHz, depth: 40, enabled: true });
      notchFilterModule.handleNotchChange(0, { centerFrequency: 1515 as MHz, bandwidth: 1 as MHz, depth: 40, enabled: true });
      notchFilterModule.handleNotchChange(0, { enabled: false });
      notchFilterModule.handlePowerToggle(false);
      EventBus.getInstance().off(Events.EQUIPMENT_ACTION, listener);

      expect(messages).toEqual(['Notch 1: 1515.00 MHz, 1.0 MHz, 40 dB, ENABLED', 'Notch 1: 1515.00 MHz, 1.0 MHz, 40 dB, DISABLED', 'Notch filter Power OFF']);
    });
  });

  describe('handlePowerToggle', () => {
    it('should toggle power state', () => {
      expect(notchFilterModule.state.isPowered).toBe(true);

      notchFilterModule.handlePowerToggle();

      expect(notchFilterModule.state.isPowered).toBe(false);

      notchFilterModule.handlePowerToggle();

      expect(notchFilterModule.state.isPowered).toBe(true);
    });

    it('should set explicit power state', () => {
      notchFilterModule.handlePowerToggle(false);

      expect(notchFilterModule.state.isPowered).toBe(false);

      notchFilterModule.handlePowerToggle(true);

      expect(notchFilterModule.state.isPowered).toBe(true);
    });
  });

  describe('getNotch', () => {
    it('should return correct notch configuration', () => {
      notchFilterModule.state.notches[1].centerFrequency = 1600 as MHz;
      notchFilterModule.state.notches[1].depth = 25;

      const notch = notchFilterModule.getNotch(1);

      expect(notch.centerFrequency).toBe(1600);
      expect(notch.depth).toBe(25);
    });

    it('should return default notch for invalid index', () => {
      const notch = notchFilterModule.getNotch(5);

      expect(notch).toEqual(DEFAULT_NOTCH);
    });
  });

  describe('sync', () => {
    it('should sync state from external source', () => {
      const newState: Partial<NotchFilterState> = {
        isPowered: false,
      };

      notchFilterModule.sync(newState);

      expect(notchFilterModule.state.isPowered).toBe(false);
    });
  });

  describe('inputSignals getter', () => {
    it('should get signals from IF Filter module', () => {
      const signals = notchFilterModule.inputSignals;

      expect(Array.isArray(signals)).toBe(true);
    });
  });
});
