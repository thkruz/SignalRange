/**
 * Propagation reference cases (phase 19.1): free-space loss, ITU-R P.838-3
 * specific rain attenuation, ITU-R P.618-14 rain attenuation along the slant
 * path, ITU-R P.676-13 gaseous attenuation. Values from the Recommendations
 * and the ITU software validation examples (`data/README.md`).
 */

import type { PathEnvironment } from '@klgs/rf-environment';
import { vi } from 'vitest';
import { slantPathGasAttenuationP676Annex1, specificRainAttenuationP838 } from '../../lib/rftk/src';
import { ANTENNA_CONFIG_KEYS } from '../../src/equipment/antenna/antenna-config-keys';
import { AntennaCore } from '../../src/equipment/antenna/antenna-core';
import { LinkBudgetManager } from '../../src/link-budget/link-budget-manager';
import { annualRainLossDb } from '../../src/simulation/rain-loss';
import { expectWithinAbs, expectWithinRel, fsplDb, loadP676LinesOrNull, readItuCsv, referenceCase } from './reference-helpers';

vi.mock('../../src/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: vi.fn(() => ({ getSatByNoradId: vi.fn(), getSatsByAzEl: () => [], satellites: [], isDeveloperMode: false })),
    destroy: vi.fn(),
  },
}));

vi.mock('../../src/events/event-bus', () => ({
  EventBus: { getInstance: vi.fn(() => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn() })) },
}));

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

  fspl(frequencyHz: number, distanceKm: number): number {
    const path = { id: '', kind: 'surface' as const, direction: { azDeg: 0, elDeg: 0 }, rangeKm: distanceKm, dopplerFactor: 1 };

    return (this as unknown as { environment_: PathEnvironment }).environment_.pathLoss(path, frequencyHz).freeSpaceDb;
  }

  gas(frequencyHz: number, elevationDeg: number): number {
    return (this as unknown as { calculateAtmosphericLoss_: (f: number, el: number) => number }).calculateAtmosphericLoss_(frequencyHz, elevationDeg);
  }
}

const antenna = new ReferenceAntenna(ANTENNA_CONFIG_KEYS.KU_BAND_4M_LEO_TRACKER, {}, 1, 1);

describe('free-space path loss', () => {
  const cases = [
    { name: 'GEO sub-satellite range at 4 GHz (C-band downlink)', km: 35_786, hz: 4e9 },
    { name: 'GEO slant range at 12 GHz (Ku downlink)', km: 38_000, hz: 12e9 },
    { name: 'LEO 2000 km at 2.2 GHz (S-band TT&C)', km: 2_000, hz: 2.2e9 },
  ];

  for (const c of cases) {
    referenceCase(`${c.name}: engine matches 20 log(4 pi d f / c) within 0.01 dB`, undefined, () => {
      expectWithinAbs(antenna.fspl(c.hz, c.km), fsplDb(c.km, c.hz), 0.01);
    });
  }
});

describe('ITU-R P.838-3 specific rain attenuation', () => {
  // Table 5, horizontal polarization
  const table5 = [
    { fGHz: 4, kH: 0.0001071, alphaH: 1.6009 },
    { fGHz: 12, kH: 0.02386, alphaH: 1.1825 },
    { fGHz: 20, kH: 0.09164, alphaH: 1.0568 },
    { fGHz: 30, kH: 0.2403, alphaH: 0.9485 },
  ];

  for (const row of table5) {
    referenceCase(`k_H at ${row.fGHz} GHz matches Table 5 within 2 %`, undefined, () => {
      expectWithinRel(specificRainAttenuationP838({ frequencyGHz: row.fGHz, rainRateMmPerH: 1, elevationDeg: 0, tiltDeg: 0 }), row.kH, 0.02);
    });
    referenceCase(`alpha_H at ${row.fGHz} GHz matches Table 5 within 0.01`, undefined, () => {
      const alpha = Math.log10(
        specificRainAttenuationP838({ frequencyGHz: row.fGHz, rainRateMmPerH: 10, elevationDeg: 0, tiltDeg: 0 }) /
          specificRainAttenuationP838({ frequencyGHz: row.fGHz, rainRateMmPerH: 1, elevationDeg: 0, tiltDeg: 0 })
      );
      expectWithinAbs(alpha, row.alphaH, 0.01);
    });
  }

  // ITU validation examples: gamma_R for the path's polarization tilt and elevation
  // The file repeats each case per site; keep the distinct (f, R, el) rows
  const rows = readItuCsv('ITURP838-3_rain_specific_attenuation.csv').filter((r, i, all) => all.findIndex((o) => o.f === r.f && o.R === r.R && o.el === r.el) === i);
  referenceCase(`gamma_R within 5 % on all ${rows.length} validation cases (14.25 and 29 GHz, tilted paths)`, undefined, () => {
    for (const row of rows) {
      expectWithinRel(specificRainAttenuationP838({ frequencyGHz: row.f, rainRateMmPerH: row.R, elevationDeg: row.el, tiltDeg: row.tau }), row.gamma_r, 0.05);
    }
  });
});

describe('P.618-14 annual rain attenuation, section 2.2.1.1', () => {
  // Independent SG3 validation data in test/reference/data. Recover the rain
  // height from the supplied geometric slant length, never from expected loss.
  const rows = readItuCsv('ITURP618-13_A_rain.csv');
  it('reproduces the published slant-path examples across sites and exceedance percentages', () => {
    for (const row of rows) {
      const predicted = annualRainLossDb({
        frequencyGHz: row.f,
        latitudeDeg: row.lat,
        elevationDeg: row.el,
        tiltDeg: row.tau,
        rainRate001MmH: row.R001,
        percent: row.p,
        stationHeightKm: row.hs,
        rainHeightKm: row.hs + row.Ls * Math.sin((row.el * Math.PI) / 180),
      });
      expectWithinAbs(predicted, row.A_rain, 0.001);
    }
  });
  // CG-3M3J-13-ValEx-Rev8.3.0, 'P.618-14 A_Rain', C29:U29 (U29 is Ap in dB).
  it('charges the published London 14.25 GHz rain allowance to the downlink budget', () => {
    const inputs = { eirpDbm: 60, fsplDb: 195, rxGainDbi: 45, systemNoiseTempK: 100, bandwidthHz: 1e6 };
    const wet = LinkBudgetManager.computeCNRDb({
      ...inputs,
      rainClimate: {
        frequencyGHz: 14.25,
        elevationDeg: 31.07699124,
        tiltDeg: 0,
        latitudeDeg: 51.5,
        rainRate001MmH: 26.48052,
        percent: 0.01,
        stationHeightKm: 0.031382984,
        rainHeightKm: 2.45273333333333,
      },
    });
    // The C/N loss is the published attenuation plus the rain's sky-noise rise on the 100 K system
    // (P.618-14 sec. 3: dT = 275 (1 - 10^(-A/10)) K), phase 51 LINK-CN-01
    const A = 6.79807226654774;
    const noiseRiseDb = 10 * Math.log10((100 + 275 * (1 - 10 ** (-A / 10))) / 100);
    expectWithinAbs(LinkBudgetManager.computeCNRDb(inputs) - wet, A + noiseRiseDb, 0.001);
  });
});

describe('ITU-R P.676-13 gaseous attenuation', () => {
  const rows = readItuCsv('ITURP676-13_A_gas.csv');

  // The validation cases sit at 38-40 GHz, above the engine's precomputed gas table (1-31 GHz, DEV-PROP-03), so this
  // checks rftk's Annex 1 directly with the private line tables; the table itself is checked against rftk in
  // src/private/app/test/gas-table.private.test.ts. Each case defines its own surface water-vapour density. The cases
  // also vary P and T, which the P.835 profile of Annex 1 does not take; with the case rho alone the model differs from
  // the published values by up to 0.05 dB, inside the 0.1 dB limit. The cases give no station height: sea level.
  it.skipIf(loadP676LinesOrNull() === undefined)(`rftk Annex 1 A_gas within 0.1 dB on all ${rows.length} validation cases (38-40 GHz, el 45 deg)`, () => {
    const lines = loadP676LinesOrNull();
    if (lines === undefined) {
      return;
    }
    for (const row of rows) {
      const gas = slantPathGasAttenuationP676Annex1({
        lines,
        frequencyGHz: row.f,
        elevationDeg: row.el,
        lowerHeightKm: 0,
        upperHeightKm: 100,
        surfaceWaterVapourDensityGm3: row.rho,
        layering: 'scaled',
      }).attenuationDb;
      expectWithinAbs(gas, row.A_gas, 0.1);
    }
  });
});
