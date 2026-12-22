import { vi } from 'vitest';
import { FILTER_BANDWIDTH_CONFIGS, IfFilterBankModuleCore, IfFilterBankState } from '../../../../src/equipment/rf-front-end/filter-module/filter-module-core';
import { RFFrontEndCore } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { SignalOrigin } from '../../../../src/signal-origin';
import { dBm, Hertz, IfSignal, MHz } from '../../../../src/types';
import { stepModule } from '../../../helpers/klgs-device';

describe('IfFilterBankModuleCore', () => {
  let rfFrontEnd: RFFrontEndCore;
  let filterModule: IfFilterBankModuleCore;

  beforeEach(() => {
    document.body.innerHTML = '<div id="test-root"></div>';
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.SYNC);

    rfFrontEnd = createRFFrontEnd('test-root');
    filterModule = rfFrontEnd.filterModule;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  describe('getDefaultState', () => {
    it('should return correct default state', () => {
      const defaultState = IfFilterBankModuleCore.getDefaultState();

      expect(defaultState.isPowered).toBe(true);
      expect(defaultState.bandwidthIndex).toBe(12);
      expect(defaultState.bandwidth).toBe(20);
      expect(defaultState.insertionLoss).toBe(2.0);
      expect(defaultState.noiseFloor).toBe(-101);
    });
  });

  describe('initialization', () => {
    it('should create module with correct initial state', () => {
      expect(filterModule).toBeDefined();
      expect(filterModule.state.isPowered).toBe(true);
      expect(filterModule.state.bandwidthIndex).toBe(12);
    });

    it('should initialize with empty output signals', () => {
      expect(filterModule.outputSignals).toEqual([]);
    });
  });

  describe('getAlarms', () => {
    it('should return empty array when insertion loss is normal', () => {
      filterModule.state.insertionLoss = 2.0;

      const alarms = filterModule.getAlarms();

      expect(alarms).toHaveLength(0);
    });

    it('should alarm when insertion loss is high', () => {
      filterModule.state.insertionLoss = 4.0;

      const alarms = filterModule.getAlarms();

      expect(alarms).toHaveLength(1);
      expect(alarms[0]).toContain('insertion loss high');
      expect(alarms[0]).toContain('4.0 dB');
    });
  });

  describe('handleBandwidthChange', () => {
    it('should update bandwidth index and characteristics', () => {
      filterModule.handleBandwidthChange(14); // 80 MHz

      expect(filterModule.state.bandwidthIndex).toBe(14);
      expect(filterModule.state.bandwidth).toBe(80);
      expect(filterModule.state.insertionLoss).toBe(1.6);
      expect(filterModule.state.noiseFloor).toBe(-95);
    });

    it('should round bandwidth index to nearest integer', () => {
      filterModule.handleBandwidthChange(10.7);

      expect(filterModule.state.bandwidthIndex).toBe(11);
    });

    it('should update to narrowest bandwidth', () => {
      filterModule.handleBandwidthChange(0); // 100 Hz

      expect(filterModule.state.bandwidth).toBe(0.0001);
      expect(filterModule.state.insertionLoss).toBe(6.0);
    });

    it('should update to widest bandwidth', () => {
      filterModule.handleBandwidthChange(16); // 320 MHz

      expect(filterModule.state.bandwidth).toBe(320);
      expect(filterModule.state.insertionLoss).toBe(1.5);
    });
  });

  describe('getFilterConfig', () => {
    it('should return current filter configuration', () => {
      filterModule.state.bandwidthIndex = 10; // 5 MHz

      const config = filterModule.getFilterConfig();

      expect(config.bandwidth).toBe(5);
      expect(config.label).toBe('5 MHz');
      expect(config.noiseFloor).toBe(-107);
      expect(config.insertionLoss).toBe(2.4);
    });
  });

  describe('sync', () => {
    it('should sync state and update filter characteristics', () => {
      const newState: Partial<IfFilterBankState> = {
        bandwidthIndex: 8, // 1 MHz
      };

      filterModule.sync(newState);

      expect(filterModule.state.bandwidthIndex).toBe(8);
      expect(filterModule.state.bandwidth).toBe(1);
      expect(filterModule.state.insertionLoss).toBe(2.8);
    });
  });

  describe('inputSignals getter', () => {
    it('should get signals from LNB module', () => {
      const signals = filterModule.inputSignals;

      expect(Array.isArray(signals)).toBe(true);
    });
  });
});
