// Third round of simulated-radio realism (blind trial 4): dense programme texture, sideband geometry, bandwidth
// changes and the empty-band background. Programmes are built once for the file; the limits are explicit because the
// first station build takes about a second.
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { backgroundPlan, gateAt } from '@app/sdr/engine/sim/sim-background';
import { rayGain, raysFor } from '@app/sdr/engine/sim/sim-multipath';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { PROGRAMME_FORMATS, stationProcessing } from '@app/sdr/engine/sim/sim-programme-formats';
import { type ScheduleGains, scheduleGains } from '@app/sdr/engine/sim/sim-programme-schedule';
import { SceneRenderer, tellsFor, type VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { beforeAll, describe, expect, it } from 'vitest';

const FS = 2_048_000;
const SEED = 4102;
const LIMIT = 120_000;
const TERMS: Record<string, number> = { 'fm-89.3': -12.5, 'fm-96.9': -11.1, 'fm-99.1': -11.03, 'fm-101.1': -10.95, 'fm-103.5': -9.86, 'pine-ridge-bulletin': -0.82 };

function clip(): { samples: Float32Array; audioRateHz: number } {
  const rate = 48_000;
  const s = new Float32Array(rate * 6);
  for (let i = 0; i < s.length; i++) {
    const t = i / rate;
    s[i] = 0.5 * Math.sin(2 * Math.PI * (140 + 40 * Math.sin(t)) * t) + 0.3 * Math.sin(2 * Math.PI * 900 * t) + 0.2 * Math.sin(2 * Math.PI * 2300 * t);
  }

  return { samples: s, audioRateHz: rate };
}

let tracks: ProgrammeTracks;
beforeAll(() => {
  tracks = buildProgrammeTracks(clip(), BULLETIN_PERIOD_S);
}, LIMIT);

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = (re[b] as number) * cr - (im[b] as number) * ci;
        const ti = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - tr;
        im[b] = (im[a] as number) - ti;
        re[a] = (re[a] as number) + tr;
        im[a] = (im[a] as number) + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

const SEG = 16_384;
const FRAMES = 8;
const WIN = new Float64Array(SEG).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SEG));
/** Display bin of the rows, Hz (four 125 Hz FFT bins). */
const ROW_BIN_HZ = 500;

/** An isolated renderer: one scene station, the rest parked far away and silent, so tells keep their sandbox indices. */
function renderer(id: string, session = 0): { r: SceneRenderer; tx: VirtualTransmitter; carrierHz: number } {
  const idx = SANDBOX_SCENE.findIndex((t) => t.id === id);
  const scene = SANDBOX_SCENE.map((t, i) => (i === idx ? t : { ...t, frequencyHz: 300_000_000, levelDbm: -200 }));
  const r = new SceneRenderer(scene, tracks, SEED, { ambient: false, multipath: true, session });
  r.prepare(FS);
  r.setStationTerms(TERMS);
  const tx = SANDBOX_SCENE[idx] as VirtualTransmitter;

  return { r, tx, carrierHz: tx.frequencyHz + tellsFor(SEED, idx).carrierOffsetHz };
}

/**
 * Waterfall-like rows of one station (no noise): eight 16384-point Hann frames power-averaged per row, reduced 4:1 to
 * 500 Hz bins over +-256 kHz (1024 bins, centre at 512), in dB. `bursts` groups of `perBurst` rows spread over a minute.
 */
function stationRows(id: string, bursts: number, perBurst: number, session = 0): number[][] {
  const { r, carrierHz } = renderer(id, session);
  const n = FRAMES * SEG;
  const x = new Float32Array(2 * n);
  const re = new Float64Array(SEG);
  const im = new Float64Array(SEG);
  const rows: number[][] = [];
  for (let b = 0; b < bursts; b++) {
    let start = Math.round((3 + (b * 57) / bursts) * FS);
    for (let k = 0; k < perBurst; k++, start += n) {
      x.fill(0);
      r.render(x, n, start, carrierHz, FS);
      const acc = new Float64Array(SEG);
      for (let f = 0; f < FRAMES; f++) {
        for (let i = 0; i < SEG; i++) {
          const w = WIN[i] as number;
          re[i] = (x[2 * (f * SEG + i)] as number) * w;
          im[i] = (x[2 * (f * SEG + i) + 1] as number) * w;
        }
        fft(re, im);
        for (let i = 0; i < SEG; i++) {
          acc[i] = (acc[i] as number) + (re[i] as number) ** 2 + (im[i] as number) ** 2;
        }
      }
      const row: number[] = [];
      for (let bin = 0; bin < 1024; bin++) {
        let s = 0;
        for (let q = 0; q < 4; q++) {
          s += acc[(bin * 4 + q - 2048 + SEG) % SEG] as number;
        }
        row.push(10 * Math.log10(s / 4 + 1e-30));
      }
      rows.push(row);
    }
  }

  return rows;
}

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);

  return s[Math.floor(s.length / 2)] as number;
};

/**
 * Isolated bright dots per row inside +-60 kHz: a bin 4 dB over the median of its 9 neighbours and 2 dB over both bins
 * 2 away, not counting the carrier (+-1 kHz), the pilot (17.5 to 20.5 kHz) and 36.5 to 39.5 kHz. Trial rows: simulated
 * hot music 0.25 to 0.72 before this round, the six real stations 0.00 to 0.12.
 */
function offDots(rows: number[][]): number {
  const w = Math.round(60_000 / ROW_BIN_HZ);
  let count = 0;
  for (const row of rows) {
    for (let k = 512 - w + 4; k <= 512 + w - 4; k++) {
      const v = row[k] as number;
      const med = median(row.slice(k - 4, k + 5));
      if (v - med > 4 && v > (row[k - 2] as number) + 2 && v > (row[k + 2] as number) + 2) {
        const off = (Math.abs(k - 512) * ROW_BIN_HZ) / 1000;
        if (off < 1 || (off > 17.5 && off < 20.5) || (off > 36.5 && off < 39.5)) {
          continue;
        }
        count++;
      }
    }
  }

  return count / rows.length;
}

describe('dense programme texture (no dotted rows)', { timeout: LIMIT }, () => {
  it('the hot-music stations show no rows of isolated dots inside the station', () => {
    // Before this round (headless, with a 9 dB floor): 103.5 1.38, 99.1 0.72 dots per row; after 0.05 and 0.14 there.
    // Without noise more dots stand out, so the bound is looser than the real range: 0.5 per row
    for (const id of ['fm-103.5', 'fm-99.1']) {
      const rows = stationRows(id, 4, 10);
      expect(offDots(rows), id).toBeLessThan(0.5);
    }
  });
});

describe('bandwidth changes are gradual, not two states with a step between them', () => {
  it('music and classical gains move at most 1.2 per second (before: 5; speech pauses stay quick) at any seed (cross-fades of a second or more)', () => {
    // Before this round: gaps and talk breaks had 0.3 s edges (gain step 1 in 0.3 s) and item changes 0.5 s cross-fades.
    // Measured on the gain averaged over 0.5 s (sim-tells-5): the classical station's note-level flutter (0.12 s steps) is
    // row-to-row raggedness, not a step between two widths, so the bound applies to what stays on screen for half a second.
    const g: ScheduleGains = { a: 0, b: 0, c: 0 };
    const W = 10;
    let worst = 0;
    for (const format of PROGRAMME_FORMATS.filter((f) => f !== 'talk')) {
      for (let seed = 1; seed <= 6; seed++) {
        const sums: number[] = [];
        for (let k = 0; k <= 4000; k++) {
          scheduleGains(format, seed * 977, k * 0.05, g);
          sums.push(g.a + g.b + g.c);
        }
        let prev = 0;
        for (let k = W; k < sums.length; k++) {
          const avg = sums.slice(k - W, k).reduce((x, y) => x + y, 0) / W;
          if (k > W) {
            worst = Math.max(worst, Math.abs(avg - prev) / 0.05);
          }
          prev = avg;
        }
      }
    }
    expect(worst).toBeLessThan(1.2);
  });

  it('loudness stays within the riding range', () => {
    const g: ScheduleGains = { a: 0, b: 0, c: 0 };
    let lo = 1;
    for (let k = 0; k <= 6000; k++) {
      scheduleGains('music-hot', 5, k * 0.05, g);
      lo = Math.min(lo, g.a + g.b + g.c);
    }
    // Hot music: item level range 2.5 dB plus phrase 1.2 dB, ridden at 0.4, plus 0.8 dB of flutter, and 1.6 s cross-fades
    expect(lo).toBeGreaterThan(0.5);
  });

  it('music stations carry a wider stereo difference than talk', () => {
    for (let seed = 1; seed <= 20; seed++) {
      expect(stationProcessing('music-hot', seed * 31).width).toBeGreaterThanOrEqual(0.85);
      expect(stationProcessing('music-soft', seed * 31).width).toBeGreaterThanOrEqual(0.85);
    }
  });

  it('a multipath ray swells for a moment, so the channel is momentarily lopsided and then settles', () => {
    let swells = 0;
    for (let key = 0; key < 8; key++) {
      for (const ray of raysFor(SEED, key)) {
        const peak = ray.eventOffsetS > 0 ? ray.eventPeriodS - ray.eventOffsetS + ray.eventLenS / 2 : ray.eventLenS / 2;
        let t0 = peak % ray.eventPeriodS;
        if (t0 < 0) t0 += ray.eventPeriodS;
        const [ar, ai] = rayGain(ray, t0, 0);
        const [br, bi] = rayGain(ray, t0 + ray.eventPeriodS / 2 + ray.eventLenS, 0);
        // Same wander phase is not guaranteed, so compare against the same instant without the swell through amplitude only
        const swollen = Math.hypot(ar, ai);
        const calm = Math.hypot(br, bi);
        if (swollen > calm * 1.2) {
          swells++;
        }
        expect(ray.eventLenS).toBeGreaterThanOrEqual(1.5);
        expect(ray.eventAmp).toBeGreaterThan(0.5);
      }
    }
    expect(swells).toBeGreaterThan(0);
  });
});

describe('interference traces look like signals, not planted lines', () => {
  const occupied = SANDBOX_SCENE.map((t) => t.frequencyHz);
  const plans = Array.from({ length: 25 }, (_, i) => backgroundPlan((i + 1) * 7919, occupied));

  it('narrow carriers drift, have a width, fade slowly, and a few come as families', () => {
    const all = plans.flatMap((p) => p.carriers);
    expect(all.length).toBeGreaterThan(20);
    for (const c of all) {
      expect(c.driftRateHzPerS).toBeGreaterThanOrEqual(40);
      expect(c.driftRateHzPerS).toBeLessThanOrEqual(300);
      expect(c.linewidthHz).toBeGreaterThanOrEqual(30);
      expect(c.edgeS ?? 0).toBeGreaterThanOrEqual(2);
    }
    expect(all.some((c) => c.familyOf)).toBe(true);
    // A fade of 2 s or more: half a second after switch-on the line is still weak
    const c = all.find((x) => !x.steady && !x.familyOf);
    expect(c).toBeDefined();
    if (c) {
      const x0 = -c.phaseS + c.periodS * 2;
      expect(gateAt(c, x0 + 0.5)).toBeLessThan(0.5);
      expect(gateAt(c, x0 + (c.edgeS ?? 0) + 0.5)).toBeGreaterThan(0.99);
    }
  });

  it('about one view in seven holds a narrow carrier, and an empty channel is seldom a centred hump', () => {
    // 40 views of 500 kHz across 88 to 108 MHz, 25 seeds. Before this round: 5.8 views of 40 and 15.1 percent humps
    let withCarrier = 0;
    let empties = 0;
    let humps = 0;
    for (const plan of plans) {
      for (let k = 0; k < 40; k++) {
        const centre = Math.round((88_250_000 + k * 500_000 - 87_900_000) / 200_000) * 200_000 + 87_900_000;
        if (plan.carriers.some((x) => Math.abs(x.frequencyHz - centre) <= 250_000)) {
          withCarrier++;
        }
        if (!occupied.some((o) => Math.abs(o - centre) < 400_000)) {
          empties++;
          if (plan.neighbours.some((n) => Math.abs(n.frequencyHz - centre) <= 40_000 && n.excessDb >= 3)) {
            humps++;
          }
        }
      }
    }
    expect(withCarrier / (plans.length * 40)).toBeLessThan(0.2);
    expect(humps / empties).toBeLessThan(0.13);
  });

  // sim-tells-7: was 3 to 8 dB every 8 to 38 s; blind trial 7's real faint patches moved 0.11 to 0.33 dB rms over 20 s, so the fade is slow and shallow
  it('faint neighbours fade slowly and shallowly', () => {
    const weak = plans.flatMap((p) => p.neighbours).filter((n) => n.excessDb < 4);
    expect(weak.length).toBeGreaterThan(50);
    expect(weak.every((n) => n.fadeDepthDb >= 0.5 && n.fadeDepthDb <= 1.5 && n.fadePeriodS >= 40)).toBe(true);
  });
});
