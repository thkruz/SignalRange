// sim-tells-9: station spacing and the digital block inner edge (blind trials 7 and 8, eight real station views, numbers only).
//
// Real station views, 500 kHz wide: nothing beyond 205 kHz of the tuned station stood more than 4.3 dB over the floor (mean over
// 205 to 248 kHz 0.0 to 1.0 dB), and no neighbour peak of 6 dB or more was within 250 kHz. Inner edge of the digital blocks:
// six of eight at 127 to 129 kHz, two at 116 to 125 kHz. The simulated cluster 96.9 / 97.3 / 97.7 MHz (400 kHz apart) showed
// +23 dB beyond 205 kHz on two views; the seeded inner-edge pick gave three of five stations the extended edge.

import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { inverseFft } from '@app/sdr/engine/sim/sim-noise';
import { buildProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { describe, expect, it } from 'vitest';

const mean = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
const KHZ = 500 / 1024;
const RATE = 48_000;
const FM = SANDBOX_SCENE.filter((t) => t.kind !== 'nfm');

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

/** Mean spectrum (linear) of the rows. */
function meanSpectrum(rows: readonly number[][]): number[] {
  const m = new Array<number>(1024).fill(0);
  for (const r of rows) {
    for (let i = 0; i < 1024; i++) {
      m[i] = (m[i] as number) + 10 ** ((r[i] as number) / 10) / rows.length;
    }
  }

  return m;
}
const at = (k: number): number => Math.round(512 + k / KHZ);
const levelDb = (m: readonly number[], lo: number, hi: number): number => 10 * Math.log10(mean(m.slice(at(lo), at(hi))));

describe('the strong stations are spaced like one market (item 1)', () => {
  it('all five are on US FM channels (odd tenths, 88.1 to 107.9 MHz) and 800 kHz or more apart', () => {
    const mhz = FM.map((t) => Math.round(t.frequencyHz / 1e5) / 10);
    expect(mhz.length).toBe(5);
    for (const f of mhz) {
      expect(f).toBeGreaterThanOrEqual(88.1);
      expect(f).toBeLessThanOrEqual(107.9);
      expect(Math.round(f * 10) % 2).toBe(1);
    }
    for (let i = 0; i < FM.length; i++) {
      for (let j = i + 1; j < FM.length; j++) {
        expect(Math.abs((FM[i] as { frequencyHz: number }).frequencyHz - (FM[j] as { frequencyHz: number }).frequencyHz)).toBeGreaterThanOrEqual(800_000);
      }
    }
    expect(mhz.slice().sort((a, b) => a - b)).toEqual([89.3, 96.9, 99.1, 101.1, 103.5]);
  });

  it('a station view shows nothing but floor beyond 205 kHz (real: 0.0 to 1.0 dB mean, 4.3 dB at most)', () => {
    for (const [mhz, gain] of [
      [96.9, 14.4],
      [99.1, 3.7],
      [101.1, 8.7],
    ] as const) {
      const m = meanSpectrum(viewRows(mhz, gain, 1, 50));
      const floor = levelDb(m, 215, 245);
      for (const [lo, hi] of [
        [205, 248],
        [-248, -205],
      ] as const) {
        const edge = levelDb(m, lo, hi) - [...m.map((x) => 10 * Math.log10(x))].sort((a, b) => a - b)[30]!;
        expect(edge, `${mhz} ${lo}..${hi}`).toBeLessThan(4);
      }
      expect(floor).toBeLessThan(levelDb(m, -60, 60) - 8);
    }
  }, 120_000);
});

describe('the digital block inner edge is a service mode, mostly the main one (item 2)', () => {
  it('four of five stations start their blocks at 129.4 kHz and one at an extended edge (real: six of eight at 127 to 129, two at 116 to 125)', () => {
    const edges = FM.map((t) => t.sidebandInnerEdgeHz);
    expect(edges.every((e) => e !== undefined)).toBe(true);
    expect(edges.filter((e) => (e as number) >= 127_000).length).toBe(4);
    expect(edges.filter((e) => (e as number) >= 110_000 && (e as number) < 127_000).length).toBe(1);
  });

  it('the main-mode station leaves the 105 to 122 kHz gap at the floor and the extended one fills it', () => {
    const find = (mhz: number) => FM.find((t) => Math.abs(t.frequencyHz - mhz * 1e6) < 1e3) as { sidebandInnerEdgeHz?: number };
    expect(find(99.1).sidebandInnerEdgeHz).toBe(129_400);
    expect(find(89.3).sidebandInnerEdgeHz).toBeLessThan(120_000);
    const main = meanSpectrum(viewRows(99.1, 3.7, 1, 50));
    const ext = meanSpectrum(viewRows(89.3, 19.7, 1, 50));
    for (const [m, extended] of [
      [main, false],
      [ext, true],
    ] as const) {
      const block = (levelDb(m, 145, 180) + levelDb(m, -180, -145)) / 2;
      const gap = (levelDb(m, 108, 120) + levelDb(m, -120, -108)) / 2;
      if (extended) {
        expect(block - gap).toBeLessThan(4);
      } else {
        expect(block - gap).toBeGreaterThan(8);
      }
    }
  }, 120_000);
});
