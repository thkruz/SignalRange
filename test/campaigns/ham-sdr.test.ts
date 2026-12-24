import '../helpers/all-campaigns';
import { OrbitalSatellite } from '@app/equipment/satellite/orbital-satellite';
import { PassPlannerService } from '@app/services/pass-planner-service';
import { dB, dBm, FECType, Hertz, IfSignal, MHz, ModulationType, RfFrequency, RfSignal } from '@app/types';
import type { Degrees, Kilometers, TleLine1, TleLine2 } from 'ootk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANTENNA_CONFIG_KEYS } from '../../src/equipment/antenna/antenna-config-keys';
import { AntennaCore, AntennaState } from '../../src/equipment/antenna/antenna-core';
import { Receiver } from '../../src/equipment/receiver/receiver';
import { SignalOrigin } from '../../src/signal-origin';
import { stepModule, withKlgsDevice } from '../helpers/klgs-device';
import { withReceiveLine } from '../helpers/receive-line';

// Mock SimulationManager (antenna pulls satellites from it during update)
vi.mock('../../src/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: vi.fn(() => ({
      update: vi.fn(),
      draw: vi.fn(),
      sync: vi.fn(),
      getSatByNoradId: vi.fn(),
      getSatsByAzEl: () => [],
      satellites: [],
      isDeveloperMode: false,
    })),
    destroy: vi.fn(),
  },
}));

/** Concrete AntennaCore exposing the private RF math under test */
class TestableAntenna extends AntennaCore {
  constructor(configId: ANTENNA_CONFIG_KEYS, initialState: Partial<AntennaState> = {}) {
    super(configId, initialState, 1, 1);
  }

  protected override addListeners_(): void {
    /* headless */
  }
  syncDomWithState(): void {
    /* headless */
  }
  draw(): void {
    /* headless */
  }

  gainAt(fHz: number): number {
    return (this as any).antennaGain_dBi(fHz as Hertz);
  }
  beamwidthAt(fHz: number): number {
    return (this as any).beamwidth3dB_deg_(fHz);
  }
  patternGainAt(thetaDeg: number, fHz: number): number {
    return (this as any).patternGain_dBi_(thetaDeg, fHz);
  }
  polLoss(signalPol: 'H' | 'V' | 'RHCP' | 'LHCP', mismatchDeg: number = 0): number {
    return (this as any).polMismatchLoss_dB_(signalPol, this.config.polType ?? 'linear', mismatchDeg as Degrees);
  }
}

// ─────────────────────────────────────────────────────────────────────────────

describe('Campaign 3: fixed-gain antenna model', () => {
  it('uses configured gain/beamwidth for the QFH instead of dish math', () => {
    const qfh = new TestableAntenna(ANTENNA_CONFIG_KEYS.VHF_QFH_137);

    expect(qfh.gainAt(137.1e6)).toBe(3.0);
    expect(qfh.beamwidthAt(137.1e6)).toBe(140);
    // Boresight pattern gain equals fixed gain
    expect(qfh.patternGainAt(0, 137.1e6)).toBe(3.0);
    // 60 deg off axis is still inside the fat main lobe (drop = 12*(60/140)^2 ~ 2.2 dB)
    expect(qfh.patternGainAt(60, 137.1e6)).toBeCloseTo(3.0 - 12 * (60 / 140) ** 2, 3);
  });

  it('caps off-axis rolloff at the front-to-back ratio for the yagi', () => {
    const yagi = new TestableAntenna(ANTENNA_CONFIG_KEYS.UHF_CROSSED_YAGI_70CM);

    expect(yagi.gainAt(435.25e6)).toBe(12.0);
    expect(yagi.beamwidthAt(435.25e6)).toBe(40);
    // Way off the back: capped at fixedFrontToBack_dB (18), not the dish sidelobe envelope
    expect(yagi.patternGainAt(180, 435.25e6)).toBe(12.0 - 18);
  });

  it('does not change parabolic antenna math (gainModel absent)', () => {
    const dish = new TestableAntenna(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK);

    // Same formula as before the change: eta * (pi*D/lambda)^2 with Ruze/blockage
    const gain = dish.gainAt(4e9);
    expect(gain).toBeGreaterThan(48);
    expect(gain).toBeLessThan(52);
    // HPBW = k*lambda/D, k = 63.6 for the CPI 9 m (datasheet 0.53 deg at 4 GHz)
    // lambda = c / f with the exact c = 299792458 m/s (was 3e8)
    expect(dish.beamwidthAt(4e9)).toBeCloseTo((63.6 * (299792458 / 4e9)) / 9.0, 6);
  });
});

describe('Campaign 3: circular polarization handedness', () => {
  it('charges the configured cross-pol loss for wrong handedness', () => {
    const yagi = new TestableAntenna(ANTENNA_CONFIG_KEYS.UHF_CROSSED_YAGI_70CM, {
      circularHandedness: 'RHCP',
    });

    // matched (phase 51 ANT-POL-01): -10 log(1 - 10^-1.8) = -10 log(0.984151) = 0.0694 dB, was a fixed 0.5
    expect(yagi.polLoss('RHCP')).toBeCloseTo(0.0694, 4);
    expect(yagi.polLoss('LHCP')).toBeCloseTo(18, 9); // wrong handedness: circularCrossPolLoss_dB
  });

  it('switches discrimination with the handedness state', () => {
    const yagi = new TestableAntenna(ANTENNA_CONFIG_KEYS.UHF_CROSSED_YAGI_70CM, {
      circularHandedness: 'RHCP',
    });

    yagi.handleCircularHandednessChange('LHCP');
    expect(yagi.state.circularHandedness).toBe('LHCP');
    expect(yagi.polLoss('LHCP')).toBeCloseTo(0.0694, 4);
    expect(yagi.polLoss('RHCP')).toBeCloseTo(18, 9);
  });

  it('a feed with no handedness set is dual-circular: either hand arrives matched', () => {
    // X_BAND_3M_ANTESTAR_RS: circular polType, no circularCrossPolLoss_dB, xpd_dB 30, no handedness in state.
    // Phase 51 ANT-POL-01: -10 log(1 - 10^-3) = 0.0043451 dB per hand (was a fixed 0.5 dB)
    const legacy = new TestableAntenna(ANTENNA_CONFIG_KEYS.X_BAND_3M_ANTESTAR_RS);

    expect(legacy.polLoss('RHCP')).toBeCloseTo(0.0043451, 6);
    expect(legacy.polLoss('LHCP')).toBeCloseTo(0.0043451, 6);
  });
});

describe('Campaign 3: authored pass timing (Riley backyard, 2027-06-19 16:00 UTC)', () => {
  const SCENARIO_START_MS = Date.UTC(2027, 5, 19, 16, 0, 0);
  const MINUTE_MS = 60 * 1000;
  const OBSERVER = { lat: 44.48 as Degrees, lon: -73.21 as Degrees, alt: 0.05 as Kilometers };
  const planner = new PassPlannerService();

  const wxsat = new OrbitalSatellite('WXSAT-19', 63001, [], [], {
    tle1: '1 63001U 27042A   27170.66666667  .00001000  00000-0  10000-3 0  9996' as TleLine1,
    tle2: '2 63001  98.7000 242.0000 0010000  90.0000   6.0000 14.19000000123450' as TleLine2,
    observer: OBSERVER,
  });

  const cubehop = new OrbitalSatellite('CUBEHOP-1', 63002, [], [], {
    tle1: '1 63002U 27042A   27170.66666667  .00001000  00000-0  10000-3 0  9997' as TleLine1,
    tle2: '2 63002  97.5000  94.0000 0010000  90.0000 226.0000 14.90000000123456' as TleLine2,
    observer: OBSERVER,
  });

  const navstar = new OrbitalSatellite('NAVSTAR-77', 63003, [], [], {
    tle1: '1 63003U 27042A   27170.66666667  .00001000  00000-0  10000-3 0  9998' as TleLine1,
    tle2: '2 63003  55.0000  32.0000 0010000  90.0000 328.0000  2.00565000123455' as TleLine2,
    observer: OBSERVER,
  });

  it('WXSAT-19: AOS ~T+3.0 min with a high pass for the QFH', () => {
    const passes = planner.getPasses(wxsat, SCENARIO_START_MS, { horizonHours: 1 });

    expect(passes.length).toBeGreaterThanOrEqual(1);
    expect(passes[0].aosMs).toBeGreaterThan(SCENARIO_START_MS + 2 * MINUTE_MS);
    expect(passes[0].aosMs).toBeLessThan(SCENARIO_START_MS + 4 * MINUTE_MS);
    expect(passes[0].losMs).toBeGreaterThan(SCENARIO_START_MS + 17 * MINUTE_MS);
    expect(passes[0].losMs).toBeLessThan(SCENARIO_START_MS + 19.5 * MINUTE_MS);
    expect(passes[0].maxEl).toBeGreaterThan(50);
  });

  it('CUBEHOP-1: AOS ~T+18 min for the yagi second act', () => {
    const passes = planner.getPasses(cubehop, SCENARIO_START_MS, { horizonHours: 1 });

    expect(passes.length).toBeGreaterThanOrEqual(1);
    expect(passes[0].aosMs).toBeGreaterThan(SCENARIO_START_MS + 17 * MINUTE_MS);
    expect(passes[0].aosMs).toBeLessThan(SCENARIO_START_MS + 19 * MINUTE_MS);
    expect(passes[0].maxEl).toBeGreaterThan(40);
  });

  it('CUBEHOP-1: scenario 2 window (T0 16:14) has AOS ~T+4 min at 48 deg', () => {
    const s2StartMs = Date.UTC(2027, 5, 19, 16, 14, 0);
    const passes = planner.getPasses(cubehop, s2StartMs, { horizonHours: 1 });

    expect(passes.length).toBeGreaterThanOrEqual(1);
    expect(passes[0].aosMs).toBeGreaterThan(s2StartMs + 3 * MINUTE_MS);
    expect(passes[0].aosMs).toBeLessThan(s2StartMs + 5 * MINUTE_MS);
    expect(passes[0].losMs).toBeGreaterThan(s2StartMs + 15 * MINUTE_MS);
    expect(passes[0].losMs).toBeLessThan(s2StartMs + 18 * MINUTE_MS);
    expect(passes[0].maxEl).toBeGreaterThan(40);
  });

  it('CUBEHOP-1: scenario 3 window (June 20 16:24) has AOS ~T+4.3 min at 63 deg', () => {
    const s3StartMs = Date.UTC(2027, 5, 20, 16, 24, 0);
    const passes = planner.getPasses(cubehop, s3StartMs, { horizonHours: 1 });

    expect(passes.length).toBeGreaterThanOrEqual(1);
    expect(passes[0].aosMs).toBeGreaterThan(s3StartMs + 3 * MINUTE_MS);
    expect(passes[0].aosMs).toBeLessThan(s3StartMs + 5.5 * MINUTE_MS);
    expect(passes[0].maxEl).toBeGreaterThan(55);
  });

  it('CUBEHOP-1: scenario 4 window (June 21 16:34) has AOS ~T+4.8 min nearly overhead', () => {
    const s4StartMs = Date.UTC(2027, 5, 21, 16, 34, 0);
    const passes = planner.getPasses(cubehop, s4StartMs, { horizonHours: 1 });

    expect(passes.length).toBeGreaterThanOrEqual(1);
    expect(passes[0].aosMs).toBeGreaterThan(s4StartMs + 3.5 * MINUTE_MS);
    expect(passes[0].aosMs).toBeLessThan(s4StartMs + 6 * MINUTE_MS);
    expect(passes[0].losMs).toBeGreaterThan(s4StartMs + 16 * MINUTE_MS);
    expect(passes[0].maxEl).toBeGreaterThan(75);
  });

  it('CUBEHOP-1: scenario 6 truth TLE has the briefed 16:59 pass; the tampered TLE has empty sky', () => {
    const s6StartMs = Date.UTC(2027, 5, 23, 14, 40, 0);
    const windowEndMs = Date.UTC(2027, 5, 23, 17, 30, 0);

    // Truth (roster) elements: the network's promised high pass exists
    const truthPasses = planner.getPasses(cubehop, s6StartMs, { horizonHours: 3 }).filter((p) => p.aosMs < windowEndMs && p.maxEl > 25);
    expect(truthPasses.length).toBeGreaterThanOrEqual(1);
    expect(truthPasses[0].aosMs).toBeGreaterThan(Date.UTC(2027, 5, 23, 16, 50, 0));
    expect(truthPasses[0].aosMs).toBeLessThan(Date.UTC(2027, 5, 23, 17, 10, 0));
    expect(truthPasses[0].maxEl).toBeGreaterThan(50);

    // Tampered mirror elements (RAAN +60 deg): no usable pass all afternoon
    const tampered = new OrbitalSatellite('CUBEHOP-1', 63002, [], [], {
      tle1: '1 63002U 27042A   27170.66666667  .00001000  00000-0  10000-3 0  9997' as TleLine1,
      tle2: '2 63002  97.5000 154.0000 0010000  90.0000 226.0000 14.90000000123456' as TleLine2,
      observer: OBSERVER,
    });
    const tamperedPasses = planner.getPasses(tampered, s6StartMs, { horizonHours: 3 }).filter((p) => p.aosMs < windowEndMs && p.maxEl > 5);
    expect(tamperedPasses).toHaveLength(0);
  });

  it('CUBEHOP-1: scenario 8 windows (June 26): pirate pass ~15:55 and TX pass ~17:31', () => {
    const s8StartMs = Date.UTC(2027, 5, 26, 15, 30, 0);
    const passes = planner.getPasses(cubehop, s8StartMs, { horizonHours: 3 });

    expect(passes.length).toBeGreaterThanOrEqual(2);
    // Pirate act: AOS 15:55:47, max el 28.9
    expect(passes[0].aosMs).toBeGreaterThan(Date.UTC(2027, 5, 26, 15, 54, 0));
    expect(passes[0].aosMs).toBeLessThan(Date.UTC(2027, 5, 26, 15, 57, 0));
    expect(passes[0].maxEl).toBeGreaterThan(25);
    // First TX: AOS 17:31:29, max el 25.7
    expect(passes[1].aosMs).toBeGreaterThan(Date.UTC(2027, 5, 26, 17, 30, 0));
    expect(passes[1].aosMs).toBeLessThan(Date.UTC(2027, 5, 26, 17, 33, 0));
    expect(passes[1].maxEl).toBeGreaterThan(22);
  });

  it('WXSAT-19: the sky is provably empty during the scenario 8 fake-beacon window', () => {
    const s8StartMs = Date.UTC(2027, 5, 26, 15, 30, 0);
    const passes = planner.getPasses(wxsat, s8StartMs, { horizonHours: 9 });

    // The last real pass before the epilogue ends by 17:29; nothing usable
    // rises again until a ~2 deg graze at 23:46 - the fake beacon at ~17:47
    // has no orbital alibi
    const fakeBeaconOnMs = s8StartMs + 8200 * 1000;
    const during = passes.filter((p) => p.aosMs < fakeBeaconOnMs + 30 * MINUTE_MS && p.losMs > fakeBeaconOnMs);
    expect(during).toHaveLength(0);
  });

  it('CUBEHOP-1: scenario 7 window (June 24 15:15) has the marginal ~18 deg pass', () => {
    const s7StartMs = Date.UTC(2027, 5, 24, 15, 15, 0);
    const passes = planner.getPasses(cubehop, s7StartMs, { horizonHours: 1 });

    expect(passes.length).toBeGreaterThanOrEqual(1);
    expect(passes[0].aosMs).toBeGreaterThan(s7StartMs + 15 * MINUTE_MS);
    expect(passes[0].aosMs).toBeLessThan(s7StartMs + 25 * MINUTE_MS);
    // The margin call: low, but real
    expect(passes[0].maxEl).toBeGreaterThan(12);
    expect(passes[0].maxEl).toBeLessThan(22);
  });

  it('NAVSTAR-77 (MEO): high for the scenario 5 window (June 22 16:00)', () => {
    const s5StartMs = Date.UTC(2027, 5, 22, 16, 0, 0);
    const elAtStart = navstar.ootkSatellite.rae(navstar.groundObserver, new Date(s5StartMs)).el;
    const elAtSpoofEnd = navstar.ootkSatellite.rae(navstar.groundObserver, new Date(s5StartMs + 15 * MINUTE_MS)).el;

    expect(elAtStart).toBeGreaterThan(40);
    expect(elAtSpoofEnd).toBeGreaterThan(40);
  });

  it('NAVSTAR-77 (MEO): already high overhead at scenario start and stays up for hours', () => {
    const elAtStart = navstar.ootkSatellite.rae(navstar.groundObserver, new Date(SCENARIO_START_MS)).el;
    const elAtHour = navstar.ootkSatellite.rae(navstar.groundObserver, new Date(SCENARIO_START_MS + 60 * MINUTE_MS)).el;

    expect(elAtStart).toBeGreaterThan(80);
    expect(elAtHour).toBeGreaterThan(45);
  });
});

describe('Campaign 3: receiver AFC', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="test-root"></div>';
  });

  function createReceiver(): Receiver {
    return new Receiver('test-root', [], {
      modems: [
        {
          modemNumber: 1,
          antenna_id: 1,
          frequency: 435.25 as MHz,
          bandwidth: 0.03 as MHz,
          modulation: 'QPSK' as ModulationType,
          fec: '1/2' as FECType,
          isPowered: true,
          isAfcEnabled: true,
        },
      ],
    } as any);
  }

  /** Put a carrier at a frequency into the IF ahead of the receiver */
  function tuneCarrier(receiver: Receiver, frequencyHz: number): void {
    const carrier = { signalId: 'sat', power: -60, frequency: frequencyHz, bandwidth: 30e3, modulation: 'QPSK', fec: '1/2' };
    receiver['rfFrontEnd_'] = withReceiveLine({
      agcModule: { outputSignals: [carrier], state: {} },
      couplerModule: {
        signalPathManager: {
          getTotalRxGain: () => 0,
          getNoiseFloorAt: (_tap: unknown, bandwidthHz: number) => ({ noiseFloorNoGain: -125 + 10 * Math.log10(bandwidthHz) }),
        },
      },
    }) as any;
  }

  it('slews the modem toward the carrier, rate-limited to 200 Hz per tick', () => {
    const receiver = createReceiver();
    tuneCarrier(receiver, 435.255e6); // carrier 5 kHz above the VFO

    receiver.update();
    expect(receiver.state.modems[0].frequency).toBeCloseTo(435.25 + 200 / 1e6, 9);

    receiver.update();
    expect(receiver.state.modems[0].frequency).toBeCloseTo(435.25 + 400 / 1e6, 9);
  });

  it('takes the final sub-step and holds inside the deadband', () => {
    const receiver = createReceiver();
    tuneCarrier(receiver, 435.25e6 - 150); // 150 Hz low: single partial step

    receiver.update();
    expect(receiver.state.modems[0].frequency).toBeCloseTo(435.25 - 150 / 1e6, 9);

    tuneCarrier(receiver, 435.25e6 - 155); // 5 Hz off, inside the 10 Hz deadband: hold
    receiver.update();
    expect(receiver.state.modems[0].frequency).toBeCloseTo(435.25 - 150 / 1e6, 9);
  });

  it('applies modem config changes (mode/FEC/bandwidth) via the SDR console handler', () => {
    const receiver = createReceiver();

    receiver.handleModemConfigChange(1, { modulation: 'BPSK' as ModulationType, fec: '3/4' as FECType, bandwidthMHz: 0.05 });

    const modem = receiver.state.modems[0];
    expect(modem.modulation).toBe('BPSK');
    expect(modem.fec).toBe('3/4');
    expect(modem.bandwidth).toBeCloseTo(0.05, 9);

    // Invalid bandwidth is ignored, partial updates leave other fields alone
    receiver.handleModemConfigChange(1, { bandwidthMHz: -1 });
    expect(modem.bandwidth).toBeCloseTo(0.05, 9);
    receiver.handleModemConfigChange(1, { fec: '1/2' as FECType });
    expect(modem.modulation).toBe('BPSK');
    expect(modem.fec).toBe('1/2');
  });

  it('does nothing without a carrier or when AFC is off', () => {
    const receiver = createReceiver();
    tuneCarrier(receiver, 436e6); // none in the band
    receiver.update();
    expect(receiver.state.modems[0].frequency).toBe(435.25);

    receiver.handleAfcToggle(1, false);
    tuneCarrier(receiver, 435.255e6);
    receiver.update();
    expect(receiver.state.modems[0].frequency).toBe(435.25);
  });
});

describe('Campaign 3: LNB direct sampling', () => {
  // Minimal fake front end: LNBModuleCore only touches omt/buc/gpsdo via getters
  // we stub, so exercise the core class directly through a tiny subclass.
  it('passes RF through unmixed with the wide SDR passband', async () => {
    const { LNBModuleCore } = await import('../../src/equipment/rf-front-end/lnb-module/lnb-module-core');

    class TestableLNB extends LNBModuleCore {
      initializeDom(): HTMLElement {
        return document.createElement('div');
      }
      protected addListeners_(): void {
        /* headless */
      }
      syncDomWithState_(): void {
        /* headless */
      }
      draw(): void {
        /* headless */
      }
      syncDomWithState(): void {
        /* headless */
      }
      get rxSignalsIn(): RfSignal[] {
        return [
          {
            signalId: 'WXSAT-19-APT',
            serverId: 1,
            noradId: 63001,
            frequency: 137.1e6 as RfFrequency,
            bandwidth: 34e3 as Hertz,
            power: -95 as dBm,
            modulation: 'BPSK' as ModulationType,
            fec: '1/2' as FECType,
            polarization: 'RHCP',
            feed: '',
            isDegraded: false,
            origin: SignalOrigin.OMT_RX,
            noiseFloor: null,
            gainInPath: 0 as any,
          },
        ];
      }
      isExtRefPresent(): boolean {
        return true;
      }
    }

    const mockFrontEnd = withKlgsDevice({
      gpsdoModule: { get10MhzOutput: () => ({ isWarmedUp: true }), fractionalFrequencyError: () => 0 },
      cableLossDb: () => 0,
      omtModule: { rxSignalsOut: [] },
      bucModule: { state: { isLoopback: false }, outputSignals: [] },
    } as any);

    const lnb = new TestableLNB(
      {
        ...LNBModuleCore.getDefaultState(),
        isDirectSampling: true,
        gain: 0 as dB,
      },
      mockFrontEnd,
      1
    );

    stepModule(lnb);

    expect(lnb.ifSignals).toHaveLength(1);
    // RF frequency preserved (no mixing), no bandpass attenuation at 137 MHz
    expect(lnb.ifSignals[0].frequency).toBe(137.1e6);
    expect(lnb.ifSignals[0].power).toBe(-95);
    // Legacy path: same input without the flag mixes with the LO and lands
    // wholly outside the 950-2150 MHz IF filter, so the LNB drops it (Phase 26
    // s07-F4: out-of-band carriers no longer leak through at -40 dB)
    const legacy = new TestableLNB(
      {
        ...LNBModuleCore.getDefaultState(),
        isDirectSampling: false,
        loFrequency: 6080 as MHz,
        gain: 0 as dB,
      },
      mockFrontEnd,
      1
    );
    stepModule(legacy);
    expect(legacy.ifSignals).toHaveLength(0);
  });
});

describe('Campaign 3: scenario registration', () => {
  it('registers the sandbox as free play on the open receive bench', async () => {
    const { hamSdrSandboxData } = await import('../../src/campaigns/ham-sdr/sandbox');
    const { hamSdrCampaignData } = await import('../../src/campaigns/ham-sdr/campaign-data');

    expect(hamSdrSandboxData.id).toBe('ham-sdr-sandbox');
    expect(hamSdrSandboxData.missionType).toBe('Sandbox');
    expect(hamSdrCampaignData.isDisabled).toBe(false);
    expect(hamSdrCampaignData.scenarios.map((s) => s.id)).toContain('ham-sdr-sandbox');

    // Free play: no objectives, no dialog, no satellites; the bench is the open-bench station, ready to use
    expect(hamSdrSandboxData.objectives ?? []).toHaveLength(0);
    expect(hamSdrSandboxData.dialogClips).toBeUndefined();
    expect(hamSdrSandboxData.settings.satellites).toHaveLength(0);
    const station = hamSdrSandboxData.settings.hamStation;
    expect(station).toBeDefined();
    expect(station?.devices.map((d) => d.kind).sort()).toEqual(expect.arrayContaining(['laptop', 'sdr', 'adapter', 'coax', 'antenna']));
    expect(station?.devices.find((d) => d.kind === 'sdr')?.powered).toBe(true);
    expect(station?.connections.every((c) => c.seated)).toBe(true);
    expect(station?.connections.some((c) => c.id === 'sdr.usb~laptop.usb1')).toBe(true);
  });

  it('registers the Technician scenarios in the campaign, the flat list, and a prerequisite chain', async () => {
    const { hamSdrCampaignData } = await import('../../src/campaigns/ham-sdr/campaign-data');
    const { SCENARIOS } = await import('../../src/scenario-manager');

    const ids = Array.from({ length: 12 }, (_, i) => `ham-tech-s${String(i + 1).padStart(2, '0')}`);
    const [s01, s02, s03, s04, s05, s06, s07, s08, s09, s10, s11, s12] = ids;
    const playOrder = [s01, 'ham-sdr-o02', 'ham-sdr-o03', 'ham-sdr-o04', 'ham-sdr-o05', 'ham-sdr-o06', s05, s02, s03, s04, s06, s07, s08, s09, s11, s10, s12];
    // Less than the mission before, so that saves of the older order keep what they had open (see play-order.test.ts)
    const asks: Record<string, string> = { [s05]: s01, [s02]: s01, [s10]: s09 };
    const campaignIds = hamSdrCampaignData.scenarios.map((s) => s.id);
    const flatIds = SCENARIOS.map((s) => s.id);

    expect(campaignIds).toEqual(['ham-sdr-sandbox', ...playOrder]);
    for (const id of ids) {
      expect(flatIds).toContain(id);
    }
    // The retired alpha scenarios are gone everywhere
    expect(flatIds.some((id) => id.startsWith('ham-sdr-scenario'))).toBe(false);
    // Global namespace stays collision-free
    expect(new Set(flatIds).size).toBe(flatIds.length);

    const byId = new Map(hamSdrCampaignData.scenarios.map((s) => [s.id, s]));
    playOrder.forEach((id, i) => {
      const s = byId.get(id)!;
      expect(s.number).toBe(i + 1);
      const before = asks[id] ?? playOrder[i - 1];
      expect(s.prerequisiteScenarioIds ?? []).toEqual(i === 0 ? [] : [before]);
      // Without missionBriefUrl the objectives checklist never renders. Each S page keeps its S number; O2 to O6 have pages named by play order.
      expect(s.settings.missionBriefUrl).toContain(ids.includes(id) ? `campaign-3/scenario-${ids.indexOf(id) + 1}?` : `campaign-3/opening-${i + 1}?`);
      expect(s.settings.hamStation?.schema).toBe('c3-tech-v1');
      expect(s.objectives[0].id).toBe('review-mission-brief');
      for (const obj of s.objectives) {
        expect(obj.isOptional).toBeUndefined();
      }
    });
  });
});
