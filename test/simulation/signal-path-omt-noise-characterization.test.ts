/**
 * Characterization of the OMT excess-loss noise term in SignalPathManager.antennaNoiseAtLnaK (S2 rftk adoption).
 * Expected values were captured from the pre-swap code and must not move when the local formula becomes an rftk call.
 */
import { describe, expect, it } from 'vitest';
import type { RFFrontEndCore } from '../../src/equipment/rf-front-end/rf-front-end-core';
import { SignalPathManager } from '../../src/simulation/signal-path-manager';

const antennaKs = [0, 1e-3, 2.725, 45, 290, 1e4];
const excessDbs: Array<number | undefined> = [undefined, 0, -1, 1e-9, 1e-6, 1e-3, 0.1, 0.5, 1, 3, 10, 30, 100, 400, Number.NaN, Number.POSITIVE_INFINITY];
const cases: Array<[number, number | undefined]> = [];
for (const k of antennaKs) {
  for (const e of excessDbs) {
    cases.push([k, e]);
  }
}
const EXPECTED: number[] = [
  0, 0, 0, 6.677496768913959e-8 /* Codex audit #14/#15: exact 290*(1-10^(-1e-10)) at 40 digits (mpmath) = 6.67749676891395767e-8; the old 6.677495889562124e-8 was off by 1.3e-7 */,
  0.00006677496002249761, 0.06676728053460534, 6.601205922814906, 31.537227941213786, 59.644811929958365, 144.65570224809105, 261, 289.71, 289.999999971, 290, 0, 290, 0.001, 0.001,
  0.001, 0.0010000667747286371, 0.0010667747297640148, 0.06776705030260351, 6.602183160035861, 31.53811919215192, 59.64560625819309, 144.65620343532467, 261.0001, 289.710001,
  289.99999997100014, 290, 0.001, 290, 2.725, 2.725, 2.725, 2.7250000661475045, 2.7250661475056566, 2.791139898329582, 9.264177349919489, 33.96588674762824, 61.809356369582034,
  146.02143745972538, 261.2725, 289.712725, 289.99999997127253, 290, 2.725, 290, 45, 45, 45, 45.00000005641333, 45.000056413328295, 45.05640684045165, 50.57688086582639,
  71.64352015723233, 95.38958249255103, 167.20912776131829, 265.5, 289.755, 289.99999997550003, 290, 45, 290, 290, 290, 290, 290, 290, 290, 290, 290, 290, 290, 290, 290, 290, 290,
  290, 290, 10000, 10000, 10000, 9999.999997764191, 9999.997764190131, 9997.7644472621, 9778.973415480921, 8944.046609278668, 8002.927159172773, 5156.528038520813, 1261, 299.71,
  290.000000971, 290, 10000, 290,
];
const relDiff = (a: number, b: number): number => (a === b || (Number.isNaN(a) && Number.isNaN(b)) ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)));

function manager(antennaAtLnaK: number, excessRxInsertionLossDb: number | undefined): SignalPathManager {
  const fe = {
    antenna: { systemNoise: () => ({ antennaAtLnaK }) },
    omtModule: { excessRxInsertionLossDb },
  } as unknown as RFFrontEndCore;
  return new SignalPathManager(fe);
}

describe('SignalPathManager OMT excess-loss noise characterization (S2)', () => {
  it('antennaNoiseAtLnaK over antenna temperature and OMT excess loss', () => {
    const actual = cases.map(([k, e]) => manager(k, e).antennaNoiseAtLnaK());
    expect(actual).toHaveLength(EXPECTED.length);
    actual.forEach((v, i) => expect(relDiff(v, EXPECTED[i])).toBeLessThan(1e-9));
  });

  it('no OMT module reads the antenna temperature unchanged', () => {
    const fe = { antenna: { systemNoise: () => ({ antennaAtLnaK: 77 }) } } as unknown as RFFrontEndCore;
    expect(new SignalPathManager(fe).antennaNoiseAtLnaK()).toBe(77);
  });
});
