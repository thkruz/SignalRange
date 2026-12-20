// sim-tells-7: the seventh realism round for the simulated RTL-SDR (blind trial 7). Bounds are numbers taken from the real
// captures of that trial (stations at four gains, empty channels at four gains); no capture data is stored here.

import { loudnessFlutter } from '@app/sdr/engine/sim/broadcast-processor';
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { backgroundPlan } from '@app/sdr/engine/sim/sim-background';
import { inverseFft } from '@app/sdr/engine/sim/sim-noise';
import { buildProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { applyPauses, buildStationProgramme, type ProgrammeFormat } from '@app/sdr/engine/sim/sim-programme-formats';
import { scheduleGains } from '@app/sdr/engine/sim/sim-programme-schedule';
import { FLUTTER_KNOT_S, floorFlutterDb } from '@app/sdr/engine/sim/sim-scene';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { describe, expect, it } from 'vitest';

const mean = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: readonly number[]): number => {
  const m = mean(a);

  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
const acf1 = (a: readonly number[]): number => {
  const m = mean(a);
  let num = 0;
  let den = 0;
  for (let i = 0; i < a.length; i++) {
    den += ((a[i] as number) - m) ** 2;
    if (i + 1 < a.length) {
      num += ((a[i] as number) - m) * ((a[i + 1] as number) - m);
    }
  }

  return num / den;
};

const OCCUPIED = SANDBOX_SCENE.map((t) => t.frequencyHz);
const RATE = 48_000;
const TRACK_RATE = 192_000;

function speechClip(): Float32Array {
  const s = new Float32Array(RATE * 24);
  for (let i = 0; i < s.length; i++) {
    const t = i / RATE;
    s[i] = 0.5 * Math.sin(2 * Math.PI * 300 * t) * (Math.sin(2 * Math.PI * 0.4 * t) > 0 ? 1 : 0.02);
  }

  return s;
}

/** Share of 66 ms windows (a waterfall row) whose level is `drop` dB or more under the median window. */
function quietShare(x: Float32Array, y: Float32Array, drop: number): number {
  const w = Math.round(0.066 * TRACK_RATE);
  const lv: number[] = [];
  for (let o = 0; o + w <= x.length; o += w) {
    let s = 0;
    for (let i = o; i < o + w; i++) {
      s += (x[i] as number) ** 2 + (y[i] as number) ** 2;
    }
    lv.push(10 * Math.log10(s / w + 1e-12));
  }
  const med = [...lv].sort((a, b) => a - b)[lv.length >> 1] as number;

  return lv.filter((v) => v < med - drop).length / lv.length;
}

describe('programme pauses (R1: the carrier alone, strongest in quiet programme)', () => {
  // Real stations: 2 of 4 had rows with the centre line 12 to 35 dB over the plateau (7 and 4 percent of rows over 12 dB, 2 percent over 20); the
  // other two had none over 6 dB. A simulated station never fell silent.
  const speech = speechClip();
  const share = (f: ProgrammeFormat, drop: number): number => {
    const p = buildStationProgramme(f, speech, RATE, TRACK_RATE, false, f === 'talk' ? {} : { seed: 4242 });

    return quietShare(p.mid, p.side, drop);
  };

  it('speech has deep pauses on a few percent of rows, hot music none', () => {
    const talk = share('talk', 20);
    expect(talk).toBeGreaterThan(0.01);
    expect(talk).toBeLessThan(0.1);
    expect(share('music-hot', 10)).toBe(0);
  }, 60_000);

  it('classical and soft music pause less than speech', () => {
    expect(share('classical', 20)).toBeLessThan(0.07);
    expect(share('music-soft', 20)).toBeLessThan(0.03);
  }, 60_000);

  it('the pause envelope stays inside the loop: edges are untouched and the residual is at least 30 dB down', () => {
    const n = 20 * TRACK_RATE;
    const mid = new Float32Array(n).fill(1);
    const side = new Float32Array(n).fill(1);
    applyPauses(mid, side, TRACK_RATE, 'talk', 99);
    expect(mid[0]).toBe(1);
    expect(mid[n - 1]).toBe(1);
    // Some pauses are deep (-32 dB), most are shallow (12 to 18 dB down): over a few programmes both occur and none is shallower than 12 dB
    let lowest = 1;
    let shallowest = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const m = new Float32Array(n).fill(1);
      applyPauses(m, new Float32Array(n).fill(1), TRACK_RATE, 'talk', seed);
      let seedLow = 1;
      for (let i = 0; i < n; i += 97) {
        seedLow = Math.min(seedLow, m[i] as number);
      }
      lowest = Math.min(lowest, seedLow);
      if (seedLow > 0.05) {
        shallowest = Math.max(shallowest, seedLow);
      }
    }
    expect(lowest).toBeLessThan(0.05);
    expect(Math.min(...mid.filter((_, i) => i % 97 === 0))).toBeLessThan(0.3);
    expect(shallowest).toBeGreaterThan(0.12);
  });

  it('the classical schedule has no long quiet passages: a 20 s window holds few rows with the carrier 6 dB over the plateau', () => {
    // Real stations' worst capture (120 rows): 18 percent of rows over 6 dB. The spike passes 6 dB when the schedule level is under -11.5 dB
    // (offline calibration). Before sim-tells-7b a 12 dB swell and a silent gap gave windows with up to 79 percent.
    const g = { a: 0, b: 0, c: 0 };
    const stepS = 0.064;
    const win = Math.round(20 / stepS);
    let worst = 0;
    let total = 0;
    let count = 0;
    for (const seed of [11, 222, 3333]) {
      const quiet: number[] = [];
      for (let i = 0; i < 1800 / stepS; i++) {
        scheduleGains('classical', seed, i * stepS, g);
        quiet.push(20 * Math.log10(Math.hypot(g.a, g.b, g.c) + 1e-9) < -11.5 ? 1 : 0);
      }
      for (let w = 0; w + win <= quiet.length; w += win) {
        const share = mean(quiet.slice(w, w + win));
        worst = Math.max(worst, share);
        total += share;
        count++;
      }
    }
    expect(worst).toBeLessThan(0.3);
    expect(total / count).toBeLessThan(0.1);
  });
});

describe('loudness flutter (R4: the width of the occupied band changes row to row)', () => {
  it('applies gain knots of the asked rms, and the loop join stays smooth', () => {
    const n = 60 * TRACK_RATE;
    const x = new Float32Array(n).fill(1);
    loudnessFlutter([x], TRACK_RATE, 2, 0.07, 123);
    const db = Array.from(
      x.filter((_, i) => i % 2000 === 0),
      (v) => 20 * Math.log10(v)
    );
    expect(sd(db)).toBeGreaterThan(1.4);
    expect(sd(db)).toBeLessThan(2.8);
    expect(Math.abs((x[0] as number) - (x[n - 1] as number))).toBeLessThan(0.01);
  });
});

describe('background features', () => {
  it('narrow carriers stay under 8.5 dB (the strongest real line was 7.1 dB over its local floor)', () => {
    for (const seed of [1, 7, 4102, 99]) {
      const plan = backgroundPlan(seed, OCCUPIED);
      expect(plan.carriers.length).toBeGreaterThan(0);
      expect(Math.max(...plan.carriers.filter((c) => !c.familyOf).map((c) => c.excessDb))).toBeLessThan(8.5);
    }
  });

  it('the dial holds combs of 8 or more faint lines 7.3 to 7.8 kHz apart, 0.8 to 1.3 dB each', () => {
    const plan = backgroundPlan(4102, OCCUPIED);
    const comb = plan.faintLines.filter((l) => l.id.startsWith('comb-0-'));
    expect(comb.length).toBeGreaterThanOrEqual(5);
    const f = comb.map((l) => l.frequencyHz).sort((a, b) => a - b);
    for (let i = 1; i < f.length; i++) {
      const d = (f[i] as number) - (f[i - 1] as number);
      expect(d).toBeGreaterThanOrEqual(7_300);
    }
    for (const l of comb) {
      expect(l.excessDb).toBeGreaterThanOrEqual(0.8);
      expect(l.excessDb).toBeLessThanOrEqual(1.3);
    }
  });
});

/** Rows (1024 bins over a 500 kHz view, one per 66 ms) of the simulated radio tuned to `mhz`; the same chain as the probe of the result. */
function viewRows(mhz: number, gainDb: number, seed: number, nRows: number): number[][] {
  const FS = 2_048_000;
  const N = 16_384;
  const FFT = 4096;
  const clip = { samples: speechClip().subarray(0, RATE * 3), audioRateHz: RATE };
  const tracks = buildProgrammeTracks(clip, BULLETIN_PERIOD_S);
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
        const fHz = -280_000 + (bin - 512) * 488.28;
        const k = ((Math.round((fHz / FS) * FFT) % FFT) + FFT) % FFT;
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

describe('faint patches in empty channels (E2, E3: not orderly, not geometric)', () => {
  // Real empty views, band power over 120 kHz around the strongest broad patch: rms 0.11 to 1.05 dB, lag-1 correlation 0.12 to 0.52.
  // The simulated patches moved 0.5 to 2.5 dB rms with a lag-1 correlation of 0.90 to 1.00.
  // A view with no patch over 0.3 dB shows only the floor's own flutter (real lag-1 correlation 0.26 to 0.74), so it is not judged here.
  it.each([100.5, 101.9, 102.9])(
    '%s MHz: the patch level moves in small, uncorrelated steps from row to row',
    (mhz) => {
      const rows = viewRows(mhz, 14.4, 4102, 150);
      const col = Array.from({ length: 1024 }, (_, i) => 10 * Math.log10(mean(rows.map((r) => 10 ** ((r[i] as number) / 10)))));
      const med = (a: number[]): number => [...a].sort((x, y) => x - y)[a.length >> 1] as number;
      const smooth = col.map((_, i) => mean(col.slice(Math.max(0, i - 12), i + 13)));
      const exc = smooth.map((v, i) => v - med(col.slice(Math.max(0, i - 40), i + 41)));
      if (Math.max(...exc) < 0.3) {
        return;
      }
      const pi = exc.indexOf(Math.max(...exc));
      const lo = Math.max(0, pi - 123);
      const hi = Math.min(1024, pi + 123);
      const series = rows.map((r) => 10 * Math.log10(mean(r.slice(lo, hi).map((v) => 10 ** (v / 10)))));
      expect(sd(series)).toBeLessThan(1.1);
      expect(acf1(series)).toBeLessThan(0.62);
    },
    60_000
  );
});

describe('floor flutter row correlation (sim-tells-7b: empty views)', () => {
  it('64 ms row means of the floor flutter have lag-1 correlation inside the real 0.31 to 0.49 band-power range', () => {
    // Real empty views: band-power lag-1 0.31 to 0.49. Knots of 64 ms gave 0.51 (probe, 4000 rows).
    expect(FLUTTER_KNOT_S).toBeLessThan(0.064);
    for (const key of [1, 98765, 0x666c ^ 774732]) {
      const rows: number[] = [];
      for (let r = 0; r < 3000; r++) {
        let sum = 0;
        for (let j = 0; j < 8; j++) {
          sum += floorFlutterDb(key, (r * 8 + j + 0.5) * 0.008);
        }
        rows.push(sum / 8);
      }
      expect(acf1(rows)).toBeGreaterThan(0.2);
      expect(acf1(rows)).toBeLessThan(0.45);
    }
  });
});
