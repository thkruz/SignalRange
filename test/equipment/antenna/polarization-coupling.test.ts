/**
 * Linear polarization coupling from angles (phase 51).
 *
 * A linear carrier at polarization angle psi couples into a port at angle
 * theta with cos^2(psi - theta) + L sin^2(psi - theta): Malus's law with a
 * cross-polar leakage floor L (ITU-R P.531 polarization mismatch; Maral and
 * Bousquet, Satellite Communications Systems, polarization mismatch). The
 * expected values below are that closed form computed in the test; none is
 * read back from the model.
 *
 * Receive: the antenna adds no linear polarization loss, the OMT couples the
 * carrier into its receive port once. Uplink: the antenna sends the carrier
 * at the feed angle and the satellite couples it into its H and V ports.
 */

import { fluxToIsoPowerDbm } from '@klgs/equipment';
import type { PathArrival, PathSource } from '@klgs/rf-environment';
import { vi } from 'vitest';
import { ANTENNA_CONFIG_KEYS } from '../../../src/equipment/antenna/antenna-config-keys';
import { AntennaCore } from '../../../src/equipment/antenna/antenna-core';
import { createRFFrontEnd } from '../../../src/equipment/rf-front-end/rf-front-end-factory';
import { Satellite } from '../../../src/equipment/satellite/satellite';
import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';
import { SignalOrigin } from '../../../src/signal-origin';
import { SimulationManager } from '../../../src/simulation/simulation-manager';
import type { dBi, dBm, FECType, Hertz, ModulationType, RfFrequency, RfSignal } from '../../../src/types';

vi.mock('../../../src/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: vi.fn(() => ({ getSatByNoradId: vi.fn(), satellites: [], isDeveloperMode: false })),
    destroy: vi.fn(),
  },
}));

class HeadlessAntenna extends AntennaCore {
  protected override addListeners_(): void {
    // headless
  }
  syncDomWithState(): void {
    // headless
  }
  draw(): void {
    // headless
  }
}

/** Malus's law with a cross-polar floor L (linear power), as a dB change */
const couplingDb = (psiDeg: number, thetaDeg: number, leak: number): number => {
  const d = ((psiDeg - thetaDeg) * Math.PI) / 180;
  return 10 * Math.log10(Math.cos(d) ** 2 + leak * Math.sin(d) ** 2);
};

const XPD_DB = 30; // antenna default
const ISO_DB = 30; // OMT isolation set in the test
const LEAK_RX = 10 ** (-XPD_DB / 10) + 10 ** (-ISO_DB / 10);
const LEAK_SAT = 10 ** (-30 / 10); // satellite port XPD (DEV-POL-01)

/** Power through the site's path environment, the production antenna (receive_) and OMT (update) for a downlink carrier */
function receive(skew: number, feed: number, label: 'H' | 'V', kind: PathSource['kind'] = 'space'): number {
  const antenna = new HeadlessAntenna(ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR, { azimuth: 180, elevation: 30, polarization: feed } as never, 1, 1);
  const signal = { signalId: 'd', frequency: 11.7e9, power: 0, polarization: label, rotation: skew, bandwidth: 1e6 } as unknown as RfSignal;
  const path = antenna as unknown as { pathArrivals_: (sources: PathSource[]) => PathArrival[]; receive_: (arrival: PathArrival) => RfSignal };
  const [arrival] = path.pathArrivals_([{ id: 'd', kind, direction: { azDeg: 180, elDeg: 30 }, rangeKm: 38_000, dopplerFactor: 1, carriers: [signal] }]);
  const atAntenna = path.receive_(arrival);

  document.body.innerHTML = '<div id="test-root"></div>';
  EventBus.getInstance().clear(Events.UPDATE);
  const fe = createRFFrontEnd('test-root');
  const omt = fe.omtModule;
  omt.state.crossPolIsolation = ISO_DB;
  (fe.device.omt as unknown as { memory: { unitIsolationDb: number } }).memory.unitIsolationDb = ISO_DB;
  fe.device.omt.update({
    rxCarriers: [atAntenna],
    txCarriers: [],
    txDistortion: [],
    antenna: { polarizationDeg: feed, isLoopback: false, isLinearFeed: true, xpdDb: XPD_DB },
    hpaToFeedLossDb: 0,
    preLnaLossDb: 0,
  });
  return omt.rxSignalsOut[0].power;
}

/** Aligned co-polar reference: the carrier at the receive port angle (skew 0 / feed 0, V label, port at 90) */
const REF_DBM = receive(0, 0, 'V');

describe('receive polarization coupling from angles', () => {
  // Carriers: H at the skew s, V at s + 90; the receive port is at feed + 90 (default OMT)
  const cases = [
    { s: 0, feed: 90 },
    { s: 20, feed: 0 },
    { s: 45, feed: 0 },
    { s: 45, feed: 135 },
  ];
  for (const { s, feed } of cases) {
    it(`skew ${s}, feed ${feed}: H and V carriers`, () => {
      const port = feed + 90;
      expect(receive(s, feed, 'H')).toBeCloseTo(REF_DBM + couplingDb(s, port, LEAK_RX), 1);
      expect(receive(s, feed, 'V')).toBeCloseTo(REF_DBM + couplingDb(s + 90, port, LEAK_RX), 1);
    });
  }

  it('matches the probe expectations (cos^2 closed form, worked by hand)', () => {
    // skew 0 / feed 90: port at 180. H at 0 is 180 away: cos^2 = 1, no loss. V at 90: 90 away, down by the leakage floor.
    expect(receive(0, 90, 'H') - REF_DBM).toBeCloseTo(0, 1);
    // skew 20 / feed 0: port at 90, H carrier at 20 is 70 off: cos^2(70) = 0.117 -> -9.3 dB
    expect(receive(20, 0, 'H') - REF_DBM).toBeCloseTo(10 * Math.log10(Math.cos((70 * Math.PI) / 180) ** 2 + LEAK_RX * Math.sin((70 * Math.PI) / 180) ** 2), 2);
    // skew 45 / feed 0: both carriers 45 off the port: -3.01 dB each
    expect(receive(45, 0, 'H') - REF_DBM).toBeCloseTo(-3.01, 1);
    expect(receive(45, 0, 'V') - REF_DBM).toBeCloseTo(-3.01, 1);
  });
});

describe('rain lowers the isolation between polarizations (rainXpdDb)', () => {
  const RAIN_MMH = 80;

  /** One downlink through the site's path, the antenna and the splitter: what the splitter's coupling alone did to it */
  function wet(label: 'H' | 'V', rainMmH: number) {
    const antenna = new HeadlessAntenna(ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR, { azimuth: 180, elevation: 30, polarization: 0 } as never, 1, 1);
    antenna.updateRainRate(rainMmH);
    const signal = { signalId: 'd', frequency: 11.7e9, power: 0, polarization: label, rotation: 0, bandwidth: 1e6 } as unknown as RfSignal;
    const path = antenna as unknown as { pathArrivals_: (sources: PathSource[]) => PathArrival[]; receive_: (arrival: PathArrival) => RfSignal };
    const [arrival] = path.pathArrivals_([{ id: 'd', kind: 'space', direction: { azDeg: 180, elDeg: 30 }, rangeKm: 38_000, dopplerFactor: 1, carriers: [signal] }]);
    const atAntenna = path.receive_(arrival);

    document.body.innerHTML = '<div id="test-root"></div>';
    EventBus.getInstance().clear(Events.UPDATE);
    const fe = createRFFrontEnd('test-root');
    fe.omtModule.state.crossPolIsolation = ISO_DB;
    (fe.device.omt as unknown as { memory: { unitIsolationDb: number } }).memory.unitIsolationDb = ISO_DB;
    fe.device.omt.update({
      rxCarriers: [atAntenna],
      txCarriers: [],
      txDistortion: [],
      antenna: { polarizationDeg: 0, isLoopback: false, isLinearFeed: true, xpdDb: XPD_DB },
      hpaToFeedLossDb: 0,
      preLnaLossDb: 0,
    });

    return { antenna, fe, couplingDb: (fe.omtModule.rxSignalsOut[0].power as number) - (atAntenna.power as number), xpdDb: (atAntenna as { rainXpdDb?: number }).rainXpdDb };
  }

  // Feed 0, skew 0: the receive port is at 90, so H is the opposite polarization and V the wanted one
  it('the opposite polarization gets stronger at the splitter output by the rain leakage, the wanted one does not move', () => {
    const rain = wet('H', RAIN_MMH);
    const xpdDb = rain.xpdDb as number;

    expect(xpdDb).toBeGreaterThan(10);
    expect(xpdDb).toBeLessThan(45);
    expect(rain.couplingDb - wet('H', 0).couplingDb).toBeCloseTo(10 * Math.log10((LEAK_RX + 10 ** (-xpdDb / 10)) / LEAK_RX), 2);
    expect(wet('V', RAIN_MMH).couplingDb).toBeCloseTo(wet('V', 0).couplingDb, 2);
  });

  it('the polarization loss in the antenna figures is the coupling of the splitter, in rain too', () => {
    const { antenna, fe, couplingDb: atSplitterDb } = wet('H', RAIN_MMH);
    const carrier = { signalId: 'd', frequency: 11.7e9, polarization: 'H', rotation: 0 };
    const tracked = antenna as unknown as { rfFrontEnd_: unknown; satView_: () => unknown; trackedPolLoss_dB_: (f: number) => number };
    tracked.rfFrontEnd_ = fe;
    tracked.satView_ = () => ({ az: 180, el: 30, rotation: 0, txSignal: [carrier] });
    antenna.state.targetSatelliteId = 1;
    vi.mocked(SimulationManager.getInstance).mockReturnValueOnce({ getSatByNoradId: () => ({}) } as never);

    expect(-tracked.trackedPolLoss_dB_(11.7e9)).toBeCloseTo(atSplitterDb, 2);
  });
});

describe('ground emitter polarization coupling from angles', () => {
  // The emitter's H is horizontal (0) and its V is at 90; the receive port is at feed + 90
  const REF_SURFACE_DBM = receive(0, 0, 'V', 'surface');

  for (const feed of [0, 20, 45, 90]) {
    it(`feed ${feed}: H and V emitters are each coupled once`, () => {
      expect(receive(0, feed, 'V', 'surface') - REF_SURFACE_DBM).toBeCloseTo(couplingDb(90, feed + 90, LEAK_RX), 1);
      expect(receive(0, feed, 'H', 'surface') - REF_SURFACE_DBM).toBeCloseTo(couplingDb(0, feed + 90, LEAK_RX), 1);
    });
  }
});

describe('uplink polarization coupling at the satellite', () => {
  const UPLINK_HZ = 14.25e9;
  const carrier = (rotation: number, polarization: 'H' | 'V' = 'H'): RfSignal => ({
    signalId: 'u',
    serverId: 1,
    noradId: 1,
    frequency: UPLINK_HZ as RfFrequency,
    power: (fluxToIsoPowerDbm(-88, UPLINK_HZ) - 6) as dBm,
    bandwidth: 1e6 as Hertz,
    modulation: 'QPSK' as ModulationType,
    fec: '3/4' as FECType,
    polarization,
    rotation: rotation as never,
    feed: '',
    isDegraded: false,
    origin: SignalOrigin.ANTENNA_TX,
    noiseFloor: null,
    gainInPath: 0 as dBi,
    upstreamCn0DbHz: undefined,
  });

  /** Uplink C/N0 of the relayed carriers by id: it follows the input power one for one */
  function cn0ByIdFor(skew: number, rotation: number): Map<string, number> {
    const sat = new Satellite('T', 1, [], [], {
      az: 180 as never,
      el: 40 as never,
      rotation: skew as never,
      frequencyOffset: 2.225e9 as Hertz,
      degradationConfig: { randomDropout: false },
      transponderConfigs: (['H', 'V'] as const).map((polarization) => ({
        id: `TP-${polarization}`,
        uplinkCenterFrequency: UPLINK_HZ as RfFrequency,
        bandwidth: 36e6 as Hertz,
        frequencyOffset: 2.225e9 as Hertz,
        polarization,
        physics: { sfdDbwM2: -88, gOverTDbK: 0, satEirpDbw: 30, amplifier: 'twta', gainMode: 'fgm' },
      })),
    } as never);
    sat.rxSignal = [carrier(rotation)];
    sat.update();
    return new Map(sat.txSignal.filter((s) => s.upstreamCn0DbHz !== undefined).map((s) => [s.signalId, s.upstreamCn0DbHz as number]));
  }

  // The reference: skew 0, carrier at 0 (the H port, nothing lost but the floor)
  const REF = cn0ByIdFor(0, 0).get('u') as number;

  it('skew 45, carrier at 0 deg: the H port at 45 takes cos^2(45) = -3.01 dB', () => {
    expect((cn0ByIdFor(45, 0).get('u') as number) - REF).toBeCloseTo(couplingDb(0, 45, LEAK_SAT), 1);
  });

  it('skew 45, carrier at 45 deg (feed matched to the satellite): no loss at the H port', () => {
    expect((cn0ByIdFor(45, 45).get('u') as number) - REF).toBeCloseTo(0, 1);
  });

  it('skew 45, carrier at 135 deg (feed 90 off): the V port at 135 takes it whole, on its own transponder, and the main id stays unrenamed there', () => {
    const out = cn0ByIdFor(45, 135);
    expect((out.get('u~xp') as number) - REF).toBeCloseTo(couplingDb(135, 135, LEAK_SAT), 1);
    // the H-port leakage copy, if it clears the relay floor, is at -30 dB
    if (out.has('u')) {
      expect((out.get('u') as number) - REF).toBeCloseTo(couplingDb(135, 45, LEAK_SAT), 1);
    }
  });

  it('a matched feed: the cross-polar copy on the other transponder does not rename the main carrier', () => {
    const out = cn0ByIdFor(45, 45);
    expect(out.has('u')).toBe(true);
    expect(out.has('u#2')).toBe(false);
  });
});

describe('uplink leaves the feed at the feed angle', () => {
  for (const feed of [0, 45, 135]) {
    it(`feed ${feed}: no polarization loss at the antenna, rotation = feed angle`, () => {
      const antenna = new HeadlessAntenna(ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR, { azimuth: 180, elevation: 30, polarization: feed } as never, 1, 1);
      const send = (polarization: 'H' | 'V') => {
        const sig = { signalId: 'u', frequency: 14.25e9, power: 0, polarization, bandwidth: 1e6 };
        (antenna as unknown as { rfFrontEnd_: unknown }).rfFrontEnd_ = { omtModule: { txSignalsOut: [sig] }, lnbModule: undefined };
        return antenna.txSignalsOut[0];
      };
      const atFeed0 = new HeadlessAntenna(ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR, { azimuth: 180, elevation: 30, polarization: 0 } as never, 1, 1);
      (atFeed0 as unknown as { rfFrontEnd_: unknown }).rfFrontEnd_ = {
        omtModule: { txSignalsOut: [{ signalId: 'u', frequency: 14.25e9, power: 0, polarization: 'H', bandwidth: 1e6 }] },
        lnbModule: undefined,
      };
      const out = send('H');
      expect(out.rotation).toBe(feed);
      // Same antenna gain and feed loss whatever the feed angle: the angle costs nothing here
      expect(out.power).toBeCloseTo(atFeed0.txSignalsOut[0].power, 6);
    });
  }
});
