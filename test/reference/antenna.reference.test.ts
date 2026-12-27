/**
 * Antenna reference cases (phase 19.1, 19.4): the engine's dish configs
 * against the hardware anchors in `anchors.ts` (datasheet gain, beamwidth,
 * G/T), the ITU-R S.580-6 sidelobe envelope, and the main-lobe pointing loss
 * (one pattern term, true great-circle off-axis angle).
 */

import { clearSkyNoiseK, lossNoiseAtOutputK, skyWithRainK } from '@klgs/equipment';
import type { PathArrival, PathSource } from '@klgs/rf-environment';
import { vi } from 'vitest';
import { slantPathGasAttenuationP676Annex1 } from '../../lib/rftk/src';
import { ANTENNA_CONFIG_KEYS } from '../../src/equipment/antenna/antenna-config-keys';
import { AntennaCore } from '../../src/equipment/antenna/antenna-core';
import type { RfSignal } from '../../src/types';
import { CPI_9M_C_LINEAR, type DishAnchor, PRODELIN_1244_KU, S580_ENVELOPE_POINTS } from './anchors';
import { expectWithinAbs, expectWithinRel, loadP676LinesOrNull, referenceCase } from './reference-helpers';

vi.mock('../../src/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: vi.fn(() => ({ getSatByNoradId: vi.fn(), satellites: [], isDeveloperMode: false })),
    destroy: vi.fn(),
  },
}));

vi.mock('../../src/events/event-bus', () => ({
  EventBus: { getInstance: vi.fn(() => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn() })) },
}));

type Internals = {
  antennaGain_dBi: (f: number) => number;
  feedLossAt_: (f: number) => number;
  beamwidth3dB_deg_: (f: number) => number;
  patternGain_dBi_: (theta: number, f: number) => number;
  gOverTDbPerK: (f: number, el: number) => number;
  systemNoise: (f: number, el: number) => { skyK: number; antennaAtLnaK: number; systemK: number };
  pathArrivals_: (sources: PathSource[]) => PathArrival[];
  receive_: (arrival: PathArrival) => RfSignal;
};

class ReferenceAntenna extends AntennaCore {
  protected override addListeners_(): void {
    // headless
  }

  syncDomWithState(): void {
    // headless
  }

  draw(): void {
    // headless
  }

  get internals(): Internals {
    return this as unknown as Internals;
  }

  /** Received power for a carrier arriving from (az, el), with the dish pointed at its current az/el */
  receivedDbm(frequencyHz: number, az: number, el: number): number {
    const signal = { signalId: 'ref', frequency: frequencyHz, power: 0, polarization: 'H', rotation: this.state.polarization, bandwidth: 1e6 } as unknown as RfSignal;
    const [arrival] = this.internals.pathArrivals_([{ id: 'ref', kind: 'space', direction: { azDeg: az, elDeg: el }, rangeKm: 38_000, dopplerFactor: 1, carriers: [signal] }]);
    return this.internals.receive_(arrival).power;
  }
}

const dish = (key: ANTENNA_CONFIG_KEYS, az = 180, el = 30) => new ReferenceAntenna(key, { azimuth: az, elevation: el, polarization: 0 } as never, 1, 1);

/** Receive-side LNA noise temperature the engine config assumes, K */
const lnaK = (antenna: ReferenceAntenna) => 290 * (10 ** ((antenna.config as { lnaNF_dB?: number }).lnaNF_dB! / 10) - 1);

/**
 * Both dishes are calibrated to their datasheets since phase 19.4 (the 19.1 dish-gain deviation,
 * closed): aperture efficiency fitted so the gain at the feed flange is the
 * datasheet's, which also closes G/T now that the noise half (19.2) matches.
 */
const DISHES: Array<{ key: ANTENNA_CONFIG_KEYS; anchor: DishAnchor }> = [
  { key: ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, anchor: CPI_9M_C_LINEAR },
  { key: ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR, anchor: PRODELIN_1244_KU },
];

/**
 * DEV-NOISE-08: why no setting of the 2.4 m dish can follow its datasheet. From 40 to 5 deg the sheet's temperature
 * rises by less than the clear sky alone, seen through the largest feed loss the sheet's own 40 deg value allows.
 */
describe('Prodelin 1244 antenna temperature against the clear sky', () => {
  const sheet = PRODELIN_1244_KU.antennaNoiseK;
  const skyRiseK = (key: ANTENNA_CONFIG_KEYS, f: number) => {
    const { internals } = dish(key);
    return internals.systemNoise(f, 5).skyK - internals.systemNoise(f, 40).skyK;
  };
  // At the flange: T = g T_antenna + 290 (1 - g), so T(40) = 41 K needs g of at least this, with no ground pickup at all
  const leastFeedGain = (skyK40: number) => (290 - sheet[40]) / (290 - skyK40);

  it('rises less than the sky does at its frequency', () => {
    const sky40 = dish(ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR).internals.systemNoise(PRODELIN_1244_KU.rxFrequencyHz, 40).skyK;
    const least = leastFeedGain(sky40) * skyRiseK(ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR, PRODELIN_1244_KU.rxFrequencyHz);
    expect(sheet[5] - sheet[40]).toBe(15);
    expect(least).toBeGreaterThan(27);
  });

  it('rises less than even the C-band sky, which has next to no water vapour in it', () => {
    const sky40 = dish(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK).internals.systemNoise(CPI_9M_C_LINEAR.rxFrequencyHz, 40).skyK;
    expect(leastFeedGain(sky40) * skyRiseK(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, CPI_9M_C_LINEAR.rxFrequencyHz)).toBeGreaterThan(18);
  });
});

describe('dish configs against datasheet anchors', () => {
  for (const { key, anchor } of DISHES) {
    const antenna = dish(key);

    // Datasheet gain is quoted at the feed flange: aperture gain less feed loss
    referenceCase(`${key} receive gain at the flange within 0.5 dB of ${anchor.source} (${anchor.rxGainDbi} dBi)`, undefined, () => {
      const f = anchor.rxFrequencyHz;
      expectWithinAbs(antenna.internals.antennaGain_dBi(f) - antenna.internals.feedLossAt_(f), anchor.rxGainDbi, 0.5);
    });

    referenceCase(`${key} -3 dB beamwidth within 15 % of the datasheet (${anchor.hpbwDeg} deg)`, undefined, () => {
      expectWithinRel(antenna.internals.beamwidth3dB_deg_(anchor.rxFrequencyHz), anchor.hpbwDeg, 0.15);
    });

    // Antenna noise temperature at the LNA flange, 20 deg clear sky: sky,
    // spillover and the feed's own noise (phase 19.2 noise model)
    referenceCase(
      `${key} antenna temperature at the flange at 20 deg within 15 % of the datasheet (${anchor.antennaNoiseK[20]} K)`,
      key === ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR ? 'DEV-NOISE-08' : undefined,
      () => {
        expectWithinRel(antenna.internals.systemNoise(anchor.rxFrequencyHz, 20).antennaAtLnaK, anchor.antennaNoiseK[20], 0.15);
      }
    );

    referenceCase(`${key} system temperature at 20 deg is the antenna temperature plus the LNA's (within 15 %)`, undefined, () => {
      expectWithinRel(antenna.internals.systemNoise(anchor.rxFrequencyHz, 20).systemK, anchor.antennaNoiseK[20] + lnaK(antenna), 0.15);
    });

    // G/T at 20 deg clear sky, from the datasheet's antenna temperature with the
    // engine's own LNA: G - 10 log(T_ant + T_LNA)
    referenceCase(`${key} G/T at 20 deg within 1 dB of the datasheet gain and antenna temperature`, undefined, () => {
      const reference = anchor.rxGainDbi - 10 * Math.log10(anchor.antennaNoiseK[20] + lnaK(antenna));
      expectWithinAbs(antenna.internals.gOverTDbPerK(anchor.rxFrequencyHz, 20), reference, 1);
    });
  }

  referenceCase('the CPI datasheet is self-consistent: G - 10 log(T_ant + T_LNA) reproduces its published G/T within 0.2 dB', undefined, () => {
    const a = CPI_9M_C_LINEAR;
    expectWithinAbs(a.rxGainDbi - 10 * Math.log10(a.antennaNoiseK[20] + a.gOverT!.lnaK), a.gOverT!.dbPerK, 0.2);
  });
});

describe('ITU-R S.580-6 sidelobe envelope', () => {
  const antenna = dish(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK);
  const f = 4e9;

  referenceCase('9 m C-band pattern at 2, 10, 30 and 60 deg off axis stays under 29 - 25 log(theta) / -10 dBi', undefined, () => {
    for (const point of S580_ENVELOPE_POINTS) {
      expect(antenna.internals.patternGain_dBi_(point.thetaDeg, f), `${point.thetaDeg} deg`).toBeLessThanOrEqual(point.maxDbi + 1e-9);
    }
  });

  referenceCase('the envelope is absolute dBi, not a floor under Gmax: 10 deg off a 9 m C-band dish is 4 dBi (+/- 0.1)', undefined, () => {
    expectWithinAbs(antenna.internals.patternGain_dBi_(10, f), 29 - 25, 0.1);
  });

  referenceCase('first sidelobe (ITU-R RR Appendix 8): the main lobe gives way to G1 = 2 + 15 log(D/lambda) and never rises again', undefined, () => {
    // lambda = c / f with the exact c = 299792458 m/s (was 3e8)
    const dOverLambda = 9 / (299792458 / f);
    const g1 = 2 + 15 * Math.log10(dOverLambda);
    // Beyond the main lobe (1.2 theta3) nothing rises above the first sidelobe
    const theta3 = antenna.internals.beamwidth3dB_deg_(f);
    for (let theta = 1.2 * theta3; theta <= 5; theta += 0.01) {
      expect(antenna.internals.patternGain_dBi_(theta, f), `${theta.toFixed(2)} deg`).toBeLessThanOrEqual(g1 + 1e-9);
    }
    let previous = Infinity;
    for (let theta = 0; theta <= 90; theta += 0.05) {
      const g = antenna.internals.patternGain_dBi_(theta, f);
      expect(g, `${theta.toFixed(2)} deg`).toBeLessThanOrEqual(previous + 1e-9);
      previous = g;
    }
  });
});

describe('main-lobe pointing loss', () => {
  const f = 4e9;

  referenceCase('half a beamwidth off in elevation costs 3 dB (12 (theta/theta3)^2), charged once', undefined, () => {
    const antenna = dish(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, 180, 30);
    const halfBeam = antenna.internals.beamwidth3dB_deg_(f) / 2;
    const loss = antenna.receivedDbm(f, 180, 30) - antenna.receivedDbm(f, 180, 30 + halfBeam);
    expectWithinAbs(loss, 3, 0.1);
  });

  referenceCase('an azimuth offset at 60 deg elevation is worth cos(el) of itself on the sky', undefined, () => {
    const antenna = dish(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, 180, 60);
    const theta3 = antenna.internals.beamwidth3dB_deg_(f);
    // A full beamwidth of azimuth at 60 deg elevation is half a beamwidth of true angle
    const loss = antenna.receivedDbm(f, 180, 60) - antenna.receivedDbm(f, 180 + theta3, 60);
    expectWithinAbs(loss, 3, 0.2);
  });

  referenceCase('azimuth wraps: a target 0.2 deg across north costs what 0.2 deg across south does', undefined, () => {
    const north = dish(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, 359.9, 30);
    const south = dish(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, 179.9, 30);
    const lossNorth = north.receivedDbm(f, 359.9, 30) - north.receivedDbm(f, 0.1, 30);
    const lossSouth = south.receivedDbm(f, 179.9, 30) - south.receivedDbm(f, 180.1, 30);
    expectWithinAbs(lossNorth, lossSouth, 1e-6);
    expect(lossNorth).toBeLessThan(1.5);
  });
});

/**
 * Phase 51: the clear-sky noise chain at one reference plane (the LNA input), re-derived here from the standards
 * instead of from the engine's noise model. Attenuation comes from rftk's Annex 1 called directly (validated
 * against the SG3 workbook in rftk), not from the engine's tables. Emission is the uniform-slab radiative transfer of
 * P.618-14 section 3 / P.372-16: T = Tm (1 - t) + Tbg t with t = 10^(-A/10), Tm = 275 K (P.618 section 3), Tbg = the
 * 2.725 K cosmic background (Fixsen 2009) plus median galactic noise, P.372-16 eq. Fa = 52 - 23 log f(MHz) dB above
 * kT0 (T0 = 290 K). A passive feed of loss L at 290 K passes T t_L and adds 290 (1 - t_L) (Friis).
 */
describe.skipIf(loadP676LinesOrNull() === undefined)('clear-sky noise chain at the LNA input, re-derived (phase 51)', () => {
  const t = (db: number) => 10 ** (-db / 10);
  const galacticK = (fHz: number) => 290 * 10 ** ((52 - 23 * Math.log10(fHz / 1e6)) / 10);
  const lines = loadP676LinesOrNull();
  const annex1 = (fHz: number, el: number) =>
    lines === undefined
      ? Number.NaN
      : slantPathGasAttenuationP676Annex1({
          lines,
          frequencyGHz: fHz / 1e9,
          elevationDeg: el,
          lowerHeightKm: 0,
          upperHeightKm: 100,
          surfaceWaterVapourDensityGm3: 7.5,
          layering: 'scaled',
        }).attenuationDb;
  type Chain = { skyK: number; antennaK: number; antennaAtLnaK: number; receiverK: number; systemK: number };
  type Probe = {
    calculateAtmosphericLoss_: (f: number, el: number) => number;
    systemNoise: (f: number, el: number, weather?: boolean) => Chain;
    feedLossAt_: (f: number) => number;
    antennaGain_dBi: (f: number) => number;
    gOverTDbPerK: (f: number, el: number) => number;
    patternGain_dBi_: (offAxisDeg: number, f: number) => number;
    config: { spilloverK?: number };
  };
  /**
   * Ground the pattern sees at an elevation beyond what it sees at the zenith, as a share of all it receives: summed over
   * the sphere point by point, apart from the engine's rings. The ground replaces sky, at 290 K.
   */
  const RAD = Math.PI / 180;
  const AROUND = Array.from({ length: 720 }, (_, j) => Math.cos(((j + 0.5) / 720) * 2 * Math.PI));
  const extraGroundShare = (gainDbi: (offAxisDeg: number) => number, el: number) => {
    const steps = 3000;
    const [sinEl, cosEl] = [Math.sin(el * RAD), Math.cos(el * RAD)];
    let total = 0;
    let atElevation = 0;
    let atZenith = 0;
    for (let i = 0; i < steps; i++) {
      const from = 180 * (i / steps) ** 2;
      const to = 180 * ((i + 1) / steps) ** 2;
      const middle = (from + to) / 2;
      const power = 10 ** (gainDbi(middle) / 10) * (Math.cos(from * RAD) - Math.cos(to * RAD));
      const up = sinEl * Math.cos(middle * RAD);
      const out = cosEl * Math.sin(middle * RAD);
      total += power;
      atElevation += (power * AROUND.filter((c) => up + out * c < 0).length) / AROUND.length;
      if (middle > 90) atZenith += power;
    }
    return (atElevation - atZenith) / total;
  };
  const SPILLOVER_DEFAULT_K = 5; // AntennaCore default for parabolic dishes; read back below, not assumed

  for (const { key, anchor } of DISHES) {
    const a = dish(key) as unknown as Probe;
    const f = anchor.rxFrequencyHz;
    for (const el of [5, 20, 40]) {
      const gas = annex1(f, el);
      const sky = 275 * (1 - t(gas)) + (2.725 + galacticK(f)) * t(gas);
      const ground =
        Math.max(
          0,
          extraGroundShare((offAxisDeg) => a.patternGain_dBi_(offAxisDeg, f), el)
        ) *
        (290 - sky);
      const spill = (a.config.spilloverK ?? SPILLOVER_DEFAULT_K) + ground;
      const lf = a.feedLossAt_(f);
      const atLna = (sky + spill) * t(lf) + 290 * (1 - t(lf));

      referenceCase(`${key} ${el} deg: path gas attenuation equals direct Annex 1 within 0.2 %`, undefined, () => {
        expectWithinRel(a.calculateAtmosphericLoss_(f, el), gas, 0.002);
      });
      referenceCase(`${key} ${el} deg: sky brightness is the slab emission of that attenuation over the background (0.05 K)`, undefined, () => {
        expectWithinAbs(a.systemNoise(f, el, false).skyK, sky, 0.05);
      });
      referenceCase(`${key} ${el} deg: antenna temperature at the LNA input is sky + spillover and ground through the feed (0.05 K)`, undefined, () => {
        const n = a.systemNoise(f, el, false);
        expectWithinAbs(n.antennaK, sky + spill, 0.05);
        expectWithinAbs(n.antennaAtLnaK, atLna, 0.05);
        expectWithinAbs(n.systemK, atLna + n.receiverK, 0.05);
      });
      referenceCase(`${key} ${el} deg: G/T is gain at the LNA input over the system temperature at the same plane (0.01 dB)`, undefined, () => {
        const n = a.systemNoise(f, el, false);
        expectWithinAbs(a.gOverTDbPerK(f, el), a.antennaGain_dBi(f) - lf - 10 * Math.log10(atLna + n.receiverK), 0.01);
      });
    }
  }

  // Limits: no absorber leaves the background untouched; an opaque one radiates at its own temperature.
  referenceCase('zero gas loss gives the cosmic plus galactic background; zero feed loss adds nothing', undefined, () => {
    expectWithinAbs(clearSkyNoiseK(11.725e9, 0), 2.725 + galacticK(11.725e9), 1e-9);
    expectWithinAbs(lossNoiseAtOutputK(0), 0, 1e-12);
  });
  referenceCase('rain is a second slab over the clear sky: no rain changes nothing, opaque rain reads 275 K', undefined, () => {
    expectWithinAbs(skyWithRainK(13.1, 0), 13.1, 1e-12);
    expectWithinAbs(skyWithRainK(13.1, 200), 275, 1e-9);
    // 6.13 dB of rain over a 13.1 K sky (S14 Galway): 13.1 t + 275 (1 - t)
    expectWithinAbs(skyWithRainK(13.1, 6.13), 13.1 * t(6.13) + 275 * (1 - t(6.13)), 1e-9);
  });
});
