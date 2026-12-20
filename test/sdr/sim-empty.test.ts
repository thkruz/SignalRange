// Empty-channel detail of the simulated radio (sim-empty): the statistics the features were matched to, measured on eight
// real empty 500 kHz views of the RTL-SDR Blog V3 (blind trials 3 to 6).
import { SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { backgroundPlan, MEASURED_SPUR_RATE_HZ, SPUR_REFERENCE_RATE_HZ } from '@app/sdr/engine/sim/sim-background';
import { floorTextureLoop, inverseFft, TEXTURE_LOOP_LENGTH, WEAK_FM_LOOP_LENGTH, WEAK_FM_QUIET_SHARE, weakFmLoop } from '@app/sdr/engine/sim/sim-noise';
import { FLOOR_FLUTTER_DB, FLUTTER_KNOT_S, floorFlutterDb, knotNoiseDb } from '@app/sdr/engine/sim/sim-scene';
import { describe, expect, it } from 'vitest';

const FS = 2_048_000;
const mean = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: readonly number[]): number => {
  const m = mean(a);

  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
const corr = (a: readonly number[], lag: number): number => {
  const m = mean(a);
  let num = 0;
  let den = 0;
  for (let i = 0; i < a.length; i++) {
    den += ((a[i] as number) - m) ** 2;
    if (i + lag < a.length) {
      num += ((a[i] as number) - m) * ((a[i + lag] as number) - m);
    }
  }

  return num / den;
};

/** Power per frequency line of a periodic complex loop (forward transform through the inverse one), DC first. */
function loopSpectrum(x: Float32Array, n: number): Float64Array {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    re[i] = x[2 * i] as number;
    im[i] = -(x[2 * i + 1] as number);
  }
  inverseFft(re, im);
  const p = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    p[k] = (re[k] as number) ** 2 + (im[k] as number) ** 2;
  }

  return p;
}

/** Sums lines into bins of `binHz`, from -rate/2 up. */
function binned(p: Float64Array, n: number, binHz: number): number[] {
  const per = Math.round((binHz * n) / FS);
  const out: number[] = [];
  for (let b = 0; b < n / per; b++) {
    let s = 0;
    for (let q = 0; q < per; q++) {
      const k = (b * per + q + n / 2) % n;
      s += p[k] as number;
    }
    out.push(s);
  }

  return out;
}

describe('sim-empty: the receiver spur and the faint lines', () => {
  const occupied = SANDBOX_SCENE.map((t) => t.frequencyHz);

  it('has the measured spur 375.2 kHz below the radio centre at 2 MS/s (95.2 kHz below a view the radio sits 280 kHz above), 0.9 to 1.9 dB over the floor at the reference gain, for every seed', () => {
    for (let seed = 1; seed < 40; seed++) {
      const sp = backgroundPlan(seed, occupied).spurs;
      expect(sp.length).toBe(1);
      expect(Math.round(((sp[0]?.offsetHz ?? 0) * MEASURED_SPUR_RATE_HZ) / SPUR_REFERENCE_RATE_HZ)).toBe(-375_200);
      expect(sp[0]?.excessDb).toBeGreaterThanOrEqual(0.9);
      expect(sp[0]?.excessDb).toBeLessThanOrEqual(1.9);
    }
  });

  it('holds 0 to about 5 faint lines per 500 kHz view, 1.4 on average like the real views, 0.5 to 1.5 dB over the floor', () => {
    // Combs of 8 to 14 lines (sim-tells-7) are a separate feature and are counted in sim-tells-7.test.ts
    const counts: number[] = [];
    for (let seed = 1; seed < 30; seed++) {
      const plan = backgroundPlan(seed, occupied);
      for (const l of plan.faintLines.filter((x) => !x.id.startsWith('comb-'))) {
        expect(l.excessDb).toBeGreaterThanOrEqual(0.5);
        expect(l.excessDb).toBeLessThanOrEqual(1.5);
      }
      for (let c = 88_000_000; c < 108_000_000; c += 500_000) {
        counts.push(plan.faintLines.filter((l) => !l.id.startsWith('comb-') && Math.abs(l.frequencyHz - c) < 250_000).length);
      }
    }
    expect(mean(counts)).toBeGreaterThan(0.9);
    expect(mean(counts)).toBeLessThan(2.1);
    // Most views hold none or one; a few hold a group
    expect(counts.filter((k) => k <= 1).length / counts.length).toBeGreaterThan(0.6);
  });
});

describe('sim-empty: the floor flutter', () => {
  it('moves the floor about 0.1 dB rms from row to row with lag-1 correlation near 0.5, and lifts it briefly only rarely', () => {
    // One value per waterfall row: the flutter averaged over a row (64 ms), as the display averages it
    const rows: number[] = [];
    for (let r = 0; r < 4000; r++) {
      let s = 0;
      for (let q = 0; q < 16; q++) {
        s += floorFlutterDb(0x1234, (r + q / 16) * FLUTTER_KNOT_S);
      }
      rows.push(s / 16);
    }
    // Real: whole-view power 0.06 to 0.14 dB rms apart from rare events, lag-1 0.26 to 0.74. The flutter is one gain term on every bin,
    // so it is also the shared movement of distant strips (sim-tells-8: real strips 150 kHz apart correlate 0.04 to 0.23, the 0.2 dB
    // flutter gave 0.32 to 0.58), which is why it was lowered from 0.28 to 0.12 dB knots.
    expect(sd(rows)).toBeGreaterThan(0.05);
    expect(sd(rows)).toBeLessThan(0.15);
    expect(corr(rows, 1)).toBeGreaterThan(0.3);
    expect(corr(rows, 1)).toBeLessThan(0.75);
    expect(corr(rows, 4)).toBeLessThan(0.2);
    // Real: 0 to 2 lifted rows in 120
    const lifted = rows.filter((v) => v > 0.55 + 3 * FLOOR_FLUTTER_DB * 0.5).length;
    expect(lifted / rows.length).toBeLessThan(0.02);
    // Seeded: another session flutters differently
    const other = Array.from({ length: 200 }, (_, r) => floorFlutterDb(0x4321, r * FLUTTER_KNOT_S));
    expect(Math.abs(corr([...rows.slice(0, 200), ...other], 200))).toBeLessThan(0.3);
  });

  it('knot noise has the requested rms and is continuous', () => {
    const v = Array.from({ length: 5000 }, (_, i) => knotNoiseDb(7, i * 0.5, 0.5, 1.5, 3));
    expect(sd(v)).toBeGreaterThan(1.3);
    expect(sd(v)).toBeLessThan(1.7);
    expect(Math.abs(knotNoiseDb(7, 1.0 - 1e-9, 0.5, 1.5, 3) - knotNoiseDb(7, 1.0, 0.5, 1.5, 3))).toBeLessThan(1e-6);
  });
});

describe('sim-empty: the receiver floor texture', () => {
  const n = TEXTURE_LOOP_LENGTH;
  const tex = floorTextureLoop(FS, 99);

  it('has unit mean power', () => {
    let p = 0;
    for (let i = 0; i < 2 * n; i++) {
      p += (tex[i] as number) ** 2;
    }
    expect(p / n).toBeCloseTo(1, 1);
  });

  it('has a fixed bin-to-bin density pattern with a correlation length of one to two display bins', () => {
    const bins = binned(loopSpectrum(tex, n), n, 500).slice(200, 3896);
    const rel = bins.map((b) => b / mean(bins));
    // Exponential draws on a 500 Hz grid, interpolated, plus a gentler 6 kHz part: about 0.5 to 0.8 relative spread
    expect(sd(rel)).toBeGreaterThan(0.45);
    expect(sd(rel)).toBeLessThan(0.9);
    // At TEXTURE_SHARE (5.5%) under the floor that is 0.1 to 0.2 dB rms, as on the real views (0.09 to 0.22)
    expect(corr(rel, 1)).toBeLessThan(0.75);
    expect(corr(rel, 4)).toBeLessThan(0.35);
    // Another session draws another pattern
    const other = binned(loopSpectrum(floorTextureLoop(FS, 100), n), n, 500).slice(200, 3896);
    const a = rel.map((v) => v - 1);
    const b = other.map((v) => v / mean(other) - 1);
    const r = mean(a.map((v, i) => v * (b[i] as number))) / (sd(a) * sd(b));
    expect(Math.abs(r)).toBeLessThan(0.15);
  });
});

describe('sim-empty: the weak distant station', () => {
  const n = WEAK_FM_LOOP_LENGTH;
  const fm = weakFmLoop(FS, 5);

  it('is a constant-envelope FM signal whose loop closes without a phase jump', () => {
    for (let i = 0; i < n; i += 997) {
      expect(Math.hypot(fm[2 * i] as number, fm[2 * i + 1] as number)).toBeCloseTo(1, 4);
    }
    const dr = (fm[0] as number) - (fm[2 * n - 2] as number);
    const di = (fm[1] as number) - (fm[2 * n - 1] as number);
    // One sample's phase step at most (75 kHz peak at 2.048 MS/s is 0.23 rad)
    expect(Math.hypot(dr, di)).toBeLessThan(0.3);
  });

  it('keeps its power inside the FM channel, with a rounded top: no cusp at the carrier', () => {
    const bins = binned(loopSpectrum(fm, n), n, 2_000);
    const total = bins.reduce((x, y) => x + y, 0);
    const centre = bins.length / 2;
    /** Share of the power within +-halfKhz of the carrier. */
    const within = (halfKhz: number): number => bins.slice(centre - halfKhz / 2, centre + halfKhz / 2).reduce((x, y) => x + y, 0) / total;
    /** Mean power per 2 kHz bin from `a` to `b` kHz either side of the carrier. */
    const ring = (a: number, b: number): number => {
      let s = 0;
      let m = 0;
      for (let k = a / 2; k < b / 2; k++) {
        s += (bins[centre + k] as number) + (bins[centre - 1 - k] as number);
        m += 2;
      }

      return s / m;
    };
    const top = ((bins[centre] as number) + (bins[centre - 1] as number) + (bins[centre + 1] as number) + (bins[centre - 2] as number)) / 4;
    // Was 0.43 to 0.50 (5.5 to 6.6 dB cusp over the 10 to 20 kHz ring); real faint patches have a rounded top
    expect(within(10)).toBeGreaterThan(0.3);
    expect(within(10)).toBeLessThan(0.45);
    expect(10 * Math.log10(top / ring(10, 20))).toBeLessThan(2.5);
    expect(10 * Math.log10(top / ring(20, 40))).toBeLessThan(6);
    // Was 0.83 to 0.89 within 40 kHz: real patches are 75 to 89 kHz wide at half their dB excess
    expect(within(40)).toBeGreaterThan(0.9);
    expect(within(40)).toBeLessThan(0.97);
    expect(within(80)).toBeGreaterThan(0.99);
  });

  it('seldom goes quiet: at most a few percent of its passages are near the carrier', () => {
    expect(WEAK_FM_QUIET_SHARE).toBeLessThanOrEqual(0.03);
  });
});
