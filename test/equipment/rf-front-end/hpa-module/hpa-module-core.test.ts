import { amplifierFromDatasheet, outputPowerDbm } from '@klgs/equipment';
import { vi } from 'vitest';
import { BUCModuleCore } from '../../../../src/equipment/rf-front-end/buc-module/buc-module-core';
import { HPAModuleCore, HPAState } from '../../../../src/equipment/rf-front-end/hpa-module/hpa-module-core';
import { RFFrontEndCore } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { SignalOrigin } from '../../../../src/signal-origin';
import { FIXED_STEP_MS, SimClock } from '../../../../src/simulation/sim-clock';
import type { dB, dBm, RfSignal } from '../../../../src/types';
import { stepModule, withKlgsDevice } from '../../../helpers/klgs-device';

// Mock HTMLMediaElement.prototype.play for jsdom compatibility
Object.defineProperty(HTMLMediaElement.prototype, 'play', {
  configurable: true,
  value: vi.fn().mockResolvedValue(undefined),
});

// Concrete test implementation of abstract HPAModuleCore
class TestHPAModule extends HPAModuleCore {
  constructor(state: HPAState, rfFrontEnd: RFFrontEndCore, unit: number = 1) {
    super(state, withKlgsDevice(rfFrontEnd, { hpa: state }), unit);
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
  public testRenderPowerMeter(powerDbW: number): string {
    return this.renderPowerMeter_(powerDbW as any);
  }
}

function carrier(power: number, frequency = 6e9, id = 'c1'): RfSignal {
  return {
    signalId: id,
    serverId: 1,
    noradId: 12345,
    frequency: frequency as any,
    polarization: 'H',
    power: power as dBm,
    bandwidth: 36e6 as any,
    modulation: 'QPSK' as any,
    fec: '3/4' as any,
    feed: '',
    isDegraded: false,
    origin: SignalOrigin.BUC,
    noiseFloor: null as any,
    gainInPath: 0 as any,
  };
}

function createMockRfFrontEnd(signals: RfSignal[] = [carrier(16)]): RFFrontEndCore {
  const bucModule = {
    state: { isPowered: true, isLoopback: false, outputPower: 16 as dBm, gain: 23 as dB, isMuted: false },
    outputSignals: signals,
  } as unknown as BUCModuleCore;

  return {
    gpsdoModule: { get10MhzOutput: () => ({ isPresent: true, isWarmedUp: true }) },
    bucModule,
    cableLossDb: () => 0,
    hpaWarmup: null,
    hpaWarmupRemainingMs: 0,
    followHpaPower: () => undefined,
    state: { teamId: 1, serverId: 1, buc: bucModule.state },
  } as unknown as RFFrontEndCore;
}

/** A 1 kW C-band TWTA in ALC (the Campaign 1 station HPA) */
function c1Hpa(fe: RFFrontEndCore, overrides: Partial<HPAState> = {}): TestHPAModule {
  return new TestHPAModule(
    { ...HPAModuleCore.getDefaultState(), amplifierType: 'twta', p1db: 60 as dBm, backOff: 10, isHpaEnabled: true, isHpaSwitchEnabled: true, ...overrides },
    fe,
    1
  );
}

function runFor(module: TestHPAModule, seconds: number): void {
  const steps = Math.round((seconds * 1000) / FIXED_STEP_MS);
  for (let i = 0; i < steps; i++) {
    SimClock.step();
    stepModule(module);
  }
}

describe('HPAModuleCore (phase 19.6 amplifier model)', () => {
  let fe: RFFrontEndCore;

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '<div id="test-root"></div>';
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.DRAW);
    EventBus.getInstance().clear(Events.SYNC);
    SimClock.reset();
    fe = createMockRfFrontEnd();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('defaults', () => {
    it('starts with no RF: output -90 dBm, ALC on, 10 dB back-off', () => {
      const d = HPAModuleCore.getDefaultState();
      expect(d.outputPower).toBe(-90);
      expect(d.backOff).toBe(10);
      expect(d.isAlcEnabled).toBe(true);
      expect(d.isHpaEnabled).toBe(false);
    });

    it('defaults P1dB to 59 dBm and a TWTA (Saleh) curve 4.12 dB under Psat', () => {
      const hpa = new TestHPAModule(HPAModuleCore.getDefaultState(), fe, 1);
      expect(hpa.p1db).toBe(59);
      expect(hpa.psatDbm).toBeCloseTo(63.12, 2);
    });
  });

  describe('handlers', () => {
    it('handleHpaToggle enables and disables the output when powered', () => {
      const hpa = c1Hpa(fe, { isHpaEnabled: false, isHpaSwitchEnabled: false });
      hpa.handleHpaToggle();
      expect(hpa.state.isHpaEnabled).toBe(true);
      hpa.handleHpaToggle();
      expect(hpa.state.isHpaEnabled).toBe(false);
    });

    it('the first Enable works when the switch flag and the output disagree (nats-r3-s04-F2)', () => {
      // S4 authors isHpaEnabled: false over a base with isHpaSwitchEnabled: true
      const hpa = c1Hpa(fe, { isHpaEnabled: false, isHpaSwitchEnabled: true });
      hpa.handleHpaToggle();
      expect(hpa.state.isHpaEnabled).toBe(true);
      expect(hpa.state.isHpaSwitchEnabled).toBe(true);
    });

    it('getEnableBlockReason says why an unpowered HPA refuses Enable', () => {
      expect(c1Hpa(fe, { isPowered: false }).getEnableBlockReason()).toBe('HPA power is off');
      expect(c1Hpa(fe).getEnableBlockReason()).toBeNull();
    });

    it('handleHpaToggle does nothing when unpowered', () => {
      const hpa = c1Hpa(fe, { isPowered: false, isHpaEnabled: false, isHpaSwitchEnabled: false });
      hpa.handleHpaToggle();
      expect(hpa.state.isHpaSwitchEnabled).toBe(false);
    });

    it('handleBackOffChange clamps to 0-30 dB and sets the output on the next step', () => {
      const hpa = c1Hpa(fe);
      hpa.handleBackOffChange(40);
      expect(hpa.state.backOff).toBe(30);
      hpa.handleBackOffChange(4);
      stepModule(hpa);
      expect(hpa.state.outputPower).toBeCloseTo(56, 2);
    });

    it('handlePowerToggle refuses power without the BUC', () => {
      (fe.bucModule.state as { isPowered: boolean }).isPowered = false;
      const hpa = c1Hpa(fe, { isPowered: false });
      stepModule(hpa);
      const cb = vi.fn();
      hpa.handlePowerToggle(true, cb);
      expect(hpa.state.isPowered).toBe(false);
      expect(cb).toHaveBeenCalled();
    });
  });

  describe('alarms', () => {
    it('raises over-temperature above 85 C', () => {
      const hpa = c1Hpa(fe);
      hpa.state.temperature = 90;
      expect(hpa.getAlarms().some((a) => a.includes('over-temperature'))).toBe(true);
    });
  });

  describe('renderPowerMeter_()', () => {
    it('renders 5 LED segments, red near saturation', () => {
      const hpa = c1Hpa(fe);
      const html = hpa.testRenderPowerMeter(hpa.psatDbm - 30);
      expect((html.match(/led-segment/gu) ?? []).length).toBe(5);
      expect(html).toContain('led-red');
      expect(hpa.testRenderPowerMeter(0)).not.toContain('led-green');
    });
  });
});
