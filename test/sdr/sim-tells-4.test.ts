// Blind trial 4, fourth round of fixes: the classical station's pointed top, the talk station's dark pauses, the narrow
// weak music stations and centred humps on empty channels. Measured from the schedule, the plan and rendered blocks.

import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { backgroundPlan } from '@app/sdr/engine/sim/sim-background';
import { inverseFft } from '@app/sdr/engine/sim/sim-noise';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { scheduleGains } from '@app/sdr/engine/sim/sim-programme-schedule';
import { SceneRenderer, tellsFor, type VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { beforeAll, describe, expect, it } from 'vitest';

const FS = 2_000_000;
const SEED = 4242;
const N = 131_072;
const LIMIT = 120_000;

function clip(): { samples: Float32Array; audioRateHz: number } {
  const rate = 48_000;
  const s = new Float32Array(rate * 3);
  for (let i = 0; i < s.length; i++) {
    const t = i / rate;
    s[i] = 0.5 * Math.sin(2 * Math.PI * 440 * t) + 0.4 * Math.sin(2 * Math.PI * (800 + 600 * t) * t) + 0.3 * Math.sin(2 * Math.PI * 2300 * t);
  }

  return { samples: s, audioRateHz: rate };
}

let tracks: ProgrammeTracks;
beforeAll(() => {
  tracks = buildProgrammeTracks(clip(), BULLETIN_PERIOD_S);
}, LIMIT);

/** Station rendered alone: per-block RMS deviation (fraction of the limit) and the averaged spectrum level (dB) between two offsets. */
function measure(id: string, blocks: number, startSample = 0): { blockDev: number[]; level: (loHz: number, hiHz: number) => number } {
  const idx = SANDBOX_SCENE.findIndex((t) => t.id === id);
  const scene: VirtualTransmitter[] = SANDBOX_SCENE.map((t, i) =>
    i === idx ? { ...t, digitalSidebands: false, levelDbm: -30 } : { ...t, frequencyHz: 300_000_000, levelDbm: -200 }
  );
  const sr = new SceneRenderer(scene, tracks, SEED);
  const tx = scene[idx] as VirtualTransmitter;
  const fo = tellsFor(SEED, idx).carrierOffsetHz;
  const centre = Math.round(tx.frequencyHz + fo);
  const seg = 4096;
  const psd = new Float64Array(seg);
  let count = 0;
  const blockDev: number[] = [];
  const x = new Float32Array(2 * N);
  for (let b = 0; b < blocks; b++) {
    sr.render(x, N, startSample + b * N, centre, FS);
    let acc = 0;
    for (let i = 1; i < N; i++) {
      const re = x[2 * i] as number;
      const im = x[2 * i + 1] as number;
      const pr = x[2 * i - 2] as number;
      const pi = x[2 * i - 1] as number;
      const d = ((Math.atan2(im * pr - re * pi, re * pr + im * pi) * FS) / (2 * Math.PI) - fo) / tx.deviationHz;
      acc += d * d;
    }
    blockDev.push(Math.sqrt(acc / (N - 1)));
    for (let s0 = 0; s0 + seg <= N; s0 += seg / 2) {
      const re = new Float64Array(seg);
      const im = new Float64Array(seg);
      for (let i = 0; i < seg; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / seg);
        re[i] = (x[2 * (s0 + i)] as number) * w;
        im[i] = -(x[2 * (s0 + i) + 1] as number) * w;
      }
      inverseFft(re, im);
      for (let q = 0; q < seg; q++) psd[q] = (psd[q] as number) + (re[q] as number) ** 2 + (im[q] as number) ** 2;
      count++;
    }
  }
  const binHz = FS / seg;
  const level = (loHz: number, hiHz: number): number => {
    let sum = 0;
    let k = 0;
    for (const sign of [1, -1]) {
      for (let q = Math.ceil(loHz / binHz); q <= Math.floor(hiHz / binHz); q++) {
        sum += psd[(((sign * q) % seg) + seg) % seg] as number;
        k++;
      }
    }

    return 10 * Math.log10(sum / k / count);
  };

  return { blockDev, level };
}

const pct = (v: number[], p: number): number => {
  const s = [...v].sort((a, b) => a - b);

  return s[Math.min(s.length - 1, Math.floor(p * s.length))] as number;
};

describe('classical top (item 1)', { timeout: LIMIT }, () => {
  it('has a broad top: the level 40 to 50 kHz out is within 6 dB of the centre (before: about 17 dB down, a triangle)', () => {
    const m = measure('fm-89.3', 12, 40 * N);
    // Real classical-like station (trial picture 12): 9 dB down at 40 kHz on the display, with its floor; simulated now 1 to 2 dB
    expect(m.level(40_000, 50_000) - m.level(0, 10_000)).toBeGreaterThan(-6);
  });

  it('a quiet passage still modulates less than a loud one, and the movement gaps fall at least 14 dB (sim-tells-7b: no longer silent)', () => {
    // Loud and quiet are the programme's own dynamics (each phrase drawn 0.3 to 1.0 before the processor) plus the schedule
    const prog = tracks.programme('classical', true, 'fm-89.3').mid;
    const win = 19_200;
    const rms: number[] = [];
    for (let s = 0; s + win <= prog.length; s += win) {
      let a = 0;
      for (let i = s; i < s + win; i++) a += (prog[i] as number) ** 2;
      rms.push(Math.sqrt(a / win));
    }
    const spread = 20 * Math.log10(pct(rms, 0.9) / pct(rms, 0.1));
    expect(spread).toBeGreaterThan(1.5);
    const g = { a: 0, b: 0, c: 0 };
    let minSum = 1;
    for (let t = 0; t < 600; t += 0.05) {
      scheduleGains('classical', 89, t, g);
      minSum = Math.min(minSum, g.a + g.b + g.c);
    }
    expect(minSum).toBeLessThan(0.2);
  });

  it('the classical gain breathes: every 25 s window of any seed spans 3 dB or more (sim-tells-7b swell 7 dB, was 12; soften round; before: 0.2 dB of flutter)', () => {
    const g = { a: 0, b: 0, c: 0 };
    for (const seed of [1, 89, 4242]) {
      for (let w0 = 20; w0 < 400; w0 += 25) {
        const sums: number[] = [];
        for (let t = w0; t < w0 + 25; t += 0.1) {
          scheduleGains('classical', seed, t, g);
          sums.push(g.a + g.b + g.c);
        }
        const inGap = sums.some((v) => v < 0.1);
        if (inGap) continue;
        const spread = 20 * Math.log10(Math.max(...sums) / Math.min(...sums));
        expect(spread).toBeGreaterThan(3);
      }
    }
  });
});

describe('talk pauses (item 2)', { timeout: LIMIT }, () => {
  it('a pause narrows the talk station but never leaves a bare carrier (before: gain 0 for 0.8 to 2 s)', () => {
    const g = { a: 0, b: 0, c: 0 };
    let minSum = 1;
    for (const seed of [1, 969, 4242]) {
      for (let t = 0; t < 600; t += 0.05) {
        scheduleGains('talk', seed, t, g);
        minSum = Math.min(minSum, g.a + g.b + g.c);
      }
    }
    expect(minSum).toBeGreaterThan(0.3);
    expect(minSum).toBeLessThan(0.7);
  });

  it('the talk station is stereo with RDS, so the pilot and RDS fill a pause as they do on air', () => {
    const t = SANDBOX_SCENE.find((x) => x.id === 'fm-96.9');
    expect(t?.kind).toBe('wfm-stereo');
    expect(t?.rds).toBeDefined();
  });
});

describe('weak music stations (item 3)', { timeout: LIMIT }, () => {
  it('the soft and the second hot station fill their top: 30 to 40 kHz out within 6 dB of the centre', () => {
    for (const id of ['fm-101.1', 'fm-103.5']) {
      const m = measure(id, 8, 40 * N);
      expect(m.level(30_000, 40_000) - m.level(0, 10_000), id).toBeGreaterThan(-6);
    }
  });
});

describe('empty channels (item 4)', () => {
  it('a centred hump 3 dB or more on an empty channel is rare (under 5 percent of views; before 11 percent)', () => {
    const occupied = SANDBOX_SCENE.map((t) => t.frequencyHz);
    let empties = 0;
    let humps = 0;
    for (let i = 0; i < 25; i++) {
      const plan = backgroundPlan((i + 1) * 7919, occupied);
      for (let k = 0; k < 40; k++) {
        const centre = Math.round((88_250_000 + k * 500_000 - 87_900_000) / 200_000) * 200_000 + 87_900_000;
        if (occupied.some((o) => Math.abs(o - centre) < 400_000)) continue;
        empties++;
        if (plan.neighbours.some((n) => Math.abs(n.frequencyHz - centre) <= 40_000 && n.excessDb >= 3)) humps++;
      }
      // No faint station within 200 kHz of a station of the scene
      expect(plan.neighbours.every((n) => occupied.every((o) => Math.abs(o - n.frequencyHz) > 200_000))).toBe(true);
    }
    expect(humps / empties).toBeLessThan(0.05);
    expect(humps).toBeGreaterThan(0);
  });
});
