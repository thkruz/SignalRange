/**
 * Filter distortion at the demodulator (phase 51 MODEM-BW-01). Expected values are closed forms worked by hand
 * for brick-wall filters, or come from an independent time-domain calculation: g(kT) by direct numerical
 * integration of the truncated raised cosine (240 001 points), ISI as the sum of g(kT)^2 over 400 symbols each
 * side (numpy, phase 51 inventory evidence). That is a different method from the folded spectrum under test.
 */
import { demodFilterDistortion } from '@app/equipment/receiver/demod-filter-distortion';
import { describe, expect, it } from 'vitest';

const RS = 30e6;
const ALPHA = 0.2;
const db = (x: number) => 10 * Math.log10(x);
const brick = (halfWidthHz: number) => (f: number) => (Math.abs(f) <= halfWidthHz ? 1 : 0);
/** Brick-wall keeping `kept` of the occupied bandwidth (1 + a) Rs */
const keep = (kept: number) => brick((kept * (1 + ALPHA) * RS) / 2);

describe('demodFilterDistortion', () => {
  it('with no filter both receivers see the plain Es/N0 and no ISI', () => {
    for (const eq of ['none', 'mmse'] as const) {
      const d = demodFilterDistortion(10, () => 1, RS, ALPHA, eq);
      expect(d.snrLinear).toBeCloseTo(10, 6);
      expect(d.isiRel).toBeLessThan(1e-9);
    }
  });

  it('matched filter: truncation ISI ceiling matches the independent time-domain sum', () => {
    // Time-domain sum: kept 0.8 -> S/ISI 13.4 dB, 0.6 -> 4.1 dB, 0.5 -> 1.8 dB (printed to 0.1 dB)
    const ceiling = (kept: number) => db(demodFilterDistortion(1e12, keep(kept), RS, ALPHA, 'none').snrLinear);
    expect(ceiling(0.8)).toBeCloseTo(13.4, 1);
    expect(ceiling(0.6)).toBeCloseTo(4.1, 1);
    expect(ceiling(0.5)).toBeCloseTo(1.8, 1);
  });

  it('brick-wall at 60 % kept: both receivers match the hand closed form', () => {
    // Cut at +-0.36 Rs, inside the flat part (to 0.4 Rs); the folds are cut too, so Gf = Nf = 1 on 72 % of the
    // zone and 0 elsewhere. S = 0.72^2, N = 0.72, ISI = 0.72 - 0.72^2.
    const e = 10 ** (9.5 / 10);
    const mf = 0.72 ** 2 / (0.72 / e + (0.72 - 0.72 ** 2));
    const mmse = 1 / (0.72 / (1 + e) + 0.28) - 1;
    expect(demodFilterDistortion(e, keep(0.6), RS, ALPHA, 'none').snrLinear).toBeCloseTo(mf, 2);
    expect(demodFilterDistortion(e, keep(0.6), RS, ALPHA, 'mmse').snrLinear).toBeCloseTo(mmse, 2);
  });

  it('a finite notch after the noise costs an MMSE receiver nothing, and a matched filter its ISI', () => {
    // Notch 1 MHz deep 40 dB at -7 MHz (flat region): Gf^2 / Nf = F / F = 1 there, so SNR(f) = Es/N0 everywhere
    const notch = (f: number) => (Math.abs(f + 7e6) <= 0.5e6 ? 1e-4 : 1);
    const e = 10 ** (9.5 / 10);
    expect(demodFilterDistortion(e, notch, RS, ALPHA, 'mmse').snrLinear).toBeCloseTo(e, 6);
    // Matched filter, hand: slice w = 1/30 of the zone at amplitude 0.01. mean G = 1 - 0.99 w, mean G^2 = 1 - 0.9999 w,
    // mean N = 1 - 0.9999 w.
    const w = 1 / 30;
    const mG = 1 - 0.99 * w;
    const mG2 = 1 - 0.9999 * w;
    const expected = (mG * mG) / ((1 - 0.9999 * w) / e + (mG2 - mG * mG));
    expect(demodFilterDistortion(e, notch, RS, ALPHA, 'none').snrLinear).toBeCloseTo(expected, 1);
  });
});
