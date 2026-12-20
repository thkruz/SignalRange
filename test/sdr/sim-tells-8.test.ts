// sim-tells-8: the eighth realism round for the simulated RTL-SDR (blind trial 8). Bounds are numbers taken from the real
// captures of trials 7 and 8 (eight stations and eight empty views); no capture data is stored here.
//
// Real empty views, 12 strips of 40 bins across the view, strips 150 kHz or more apart:
//   mean pair correlation of the row-mean power 0.04 to 0.23, rms of the whole-view common component 0.06 to 0.14 dB.
//   The simulated floor flutter (one gain term on the whole spectrum) gave 0.32 to 0.58 and 0.11 to 0.20 dB.
// Real station views: both digital sideband blocks on 8 of 8 stations, outer edge 199 to 201 kHz, no block beyond 205 kHz.

import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { inverseFft } from '@app/sdr/engine/sim/sim-noise';
import { buildProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { FLOOR_FLUTTER_DB } from '@app/sdr/engine/sim/sim-scene';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { describe, expect, it } from 'vitest';

const mean = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: readonly number[]): number => {
  const m = mean(a);

  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
const corr = (a: readonly number[], b: readonly number[]): number => {
  const ma = mean(a);
  const mb = mean(b);
  let n = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    n += ((a[i] as number) - ma) * ((b[i] as number) - mb);
    da += ((a[i] as number) - ma) ** 2;
    db += ((b[i] as number) - mb) ** 2;
  }

  return n / Math.sqrt(da * db + 1e-12);
};
const powerDb = (a: readonly number[]): number => 10 * Math.log10(mean(a.map((x) => 10 ** (x / 10))));
const KHZ = 500 / 1024;
const RATE = 48_000;

/** Rows of the 500 kHz view (64 ms each) as the trials captured them, from the simulated source. */
function viewRows(mhz: number, gainDb: number, seed: number, nRows: number): number[][] {
  const FS = 2_048_000;
  const N = 16_384;
  const FFT = 4096;
  const s = new Float32Array(RATE * 3);
  for (let i = 0; i < s.length; i++) {
    s[i] = 0.5 * Math.sin((2 * Math.PI * 300 * i) / RATE) * (Math.sin((2 * Math.PI * 0.4 * i) / RATE) > 0 ? 1 : 0.1);
  }
  const tracks = buildProgrammeTracks({ samples: s, audioRateHz: RATE }, BULLETIN_PERIOD_S);
  const src = new SimulatedRtlsdrSource({
    centerFrequencyHz: (mhz + 0.28) * 1e6,
    sampleRateHz: FS,
    tunerGainDb: gainDb,
    transferBytes: 2 * N,
    seed,
    scene: SANDBOX_SCENE,
    tracks,
    now: () => Date.now(),
  } as never);
  const win = new Float64Array(FFT).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT));
  const rows: number[][] = [];
  let acc = new Array<number>(1024).fill(0);
  let cnt = 0;
  for (let b = 0; b < 48 + nRows * 8; b++) {
    const f = src.renderBlock() as unknown as { bytes?: Uint8Array; data?: Uint8Array };
    const iq = (f.bytes ?? f.data) as Uint8Array;
    if (b < 48) {
      continue;
    }
    for (let o = 0; o + FFT <= N; o += FFT) {
      const re = new Float64Array(FFT);
      const im = new Float64Array(FFT);
      for (let i = 0; i < FFT; i++) {
        re[i] = (((iq[2 * (o + i)] as number) - 127.5) / 127.5) * (win[i] as number);
        im[i] = -(((iq[2 * (o + i) + 1] as number) - 127.5) / 127.5) * (win[i] as number);
      }
      inverseFft(re, im);
      for (let bin = 0; bin < 1024; bin++) {
        const k = ((Math.round(((-280_000 + (bin - 512) * 488.28) / FS) * FFT) % FFT) + FFT) % FFT;
        acc[bin] = (acc[bin] as number) + ((re[k] as number) ** 2 + (im[k] as number) ** 2) / FFT;
      }
      cnt++;
    }
    if (cnt >= 32) {
      rows.push(acc.map((v) => 10 * Math.log10(v / cnt + 1e-12)));
      acc = new Array<number>(1024).fill(0);
      cnt = 0;
    }
  }

  return rows;
}

describe('quiet strips far apart move on their own (E, S1: no shared floor movement)', () => {
  it('the floor flutter is small enough that distant strips are nearly independent', () => {
    // The real whole-view common component is 0.06 to 0.14 dB rms; strips of 40 bins add 0.17 to 0.28 dB of their own noise.
    expect(FLOOR_FLUTTER_DB).toBeLessThanOrEqual(0.16);
    expect(FLOOR_FLUTTER_DB).toBeGreaterThanOrEqual(0.08);
  });

  it('an empty view has pair correlation under 0.3 and a common component under 0.15 dB (real 0.04 to 0.23, 0.06 to 0.14)', () => {
    for (const seed of [1, 2]) {
      const rows = viewRows(94.7, 19.7, seed, 120);
      const level = (lo: number): number => mean(rows.map((r) => powerDb(r.slice(lo, lo + 40))));
      const starts: number[] = [];
      for (let lo = 40; lo + 40 <= 984; lo += 60) {
        starts.push(lo);
      }
      const cut = [...starts.map(level)].sort((a, b) => a - b)[Math.floor(starts.length * 0.7)] as number;
      const strips = starts.filter((lo) => level(lo) <= cut);
      const series = strips.map((lo) => {
        const s = rows.map((r) => powerDb(r.slice(lo, lo + 40)));
        const m = mean(s);

        return s.map((v) => v - m);
      });
      const cs: number[] = [];
      for (let i = 0; i < strips.length; i++) {
        for (let j = i + 1; j < strips.length; j++) {
          if (Math.abs((strips[i] as number) - (strips[j] as number)) * KHZ >= 150) {
            cs.push(corr(series[i] as number[], series[j] as number[]));
          }
        }
      }
      const common = rows.map((_, t) => mean(series.map((s) => s[t] as number)));
      expect(mean(cs)).toBeLessThan(0.3);
      expect(sd(common)).toBeLessThan(0.15);
    }
  }, 90_000);
});

describe('every station carries its digital sidebands, in the same place (S2)', () => {
  it('all five broadcast stations have the blocks, between -22 and -14 dBc', () => {
    const fm = SANDBOX_SCENE.filter((t) => t.kind !== 'nfm');
    expect(fm.length).toBe(5);
    for (const t of fm) {
      expect(t.digitalSidebands).toBe(true);
      expect(t.sidebandDbc?.lower).toBeGreaterThanOrEqual(-22);
      expect(t.sidebandDbc?.lower).toBeLessThanOrEqual(-14);
      expect(t.sidebandDbc?.upper).toBeGreaterThanOrEqual(-22);
      expect(t.sidebandDbc?.upper).toBeLessThanOrEqual(-14);
    }
  });

  it('a weak station shows both blocks, over the floor inside 145 to 180 kHz and not beyond 215 kHz', () => {
    const rows = viewRows(103.5, 3.7, 1, 60);
    const m = new Array<number>(1024).fill(0);
    for (const r of rows) {
      for (let i = 0; i < 1024; i++) {
        m[i] = (m[i] as number) + 10 ** ((r[i] as number) / 10) / rows.length;
      }
    }
    const at = (k: number): number => Math.round(512 + k / KHZ);
    const band = (lo: number, hi: number): number => 10 * Math.log10(mean(m.slice(at(lo), at(hi))));
    for (const s of [-1, 1]) {
      const inside = s > 0 ? band(145, 180) : band(-180, -145);
      const outside = s > 0 ? band(215, 245) : band(-245, -215);
      expect(inside - outside).toBeGreaterThan(1.5);
    }
  }, 60_000);
});
