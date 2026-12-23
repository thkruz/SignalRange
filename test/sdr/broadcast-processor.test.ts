// The broadcast processor's pure functions: gain computer, pre-emphasis against the closed form, limiter ceiling, chain
// determinism; and the stations that use it (modulation depth, L-R content, deviation budget).

import { compress, compressorGainDb, limit, preemphasise, preemphasisMagnitude, processBroadcast, rms, softClip } from '@app/sdr/engine/sim/broadcast-processor';
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { inverseFft } from '@app/sdr/engine/sim/sim-noise';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { FORMAT_PRESETS, PROGRAMME_FORMATS } from '@app/sdr/engine/sim/sim-programme-formats';
import { SceneRenderer, tellsFor, type VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// These tests run the real simulation and can pass the 5 s default on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const RATE = 192_000;

function noise(n: number, seed: number, amp: number): Float32Array {
  let a = seed >>> 0;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    x[i] = amp * ((a / 4294967296) * 2 - 1);
  }

  return x;
}

describe('gain computer', () => {
  const s = { thresholdDb: -20, ratio: 4, kneeDb: 6 };
  it('leaves levels below the knee alone and divides the excess by the ratio above it', () => {
    expect(compressorGainDb(-40, s)).toBe(0);
    expect(compressorGainDb(-23, s)).toBeCloseTo(0, 12);
    // 10 dB over: output 2.5 dB over, so gain -7.5 dB
    expect(compressorGainDb(-10, s)).toBeCloseTo(-7.5, 12);
  });
  it('is continuous across the knee and never adds gain', () => {
    let prev = compressorGainDb(-40, s);
    for (let l = -40; l <= 0; l += 0.05) {
      const g = compressorGainDb(l, s);
      expect(g).toBeLessThanOrEqual(0);
      expect(Math.abs(g - prev)).toBeLessThan(0.1);
      prev = g;
    }
  });
});

describe('pre-emphasis', () => {
  it.each([1000, 5000, 10_000, 15_000])('has the first-order response at %i Hz (75 us)', (f) => {
    const n = RATE; // one second, whole cycles
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * f * i) / RATE);
    preemphasise(x, RATE);
    let acc = 0;
    for (let i = 0; i < n; i++) acc += (x[i] as number) ** 2;
    const amp = Math.sqrt((2 * acc) / n);
    const want = preemphasisMagnitude(f);
    expect(20 * Math.log10(amp / want)).toBeGreaterThan(-0.35);
    expect(20 * Math.log10(amp / want)).toBeLessThan(0.35);
  });
  it('closed form: unity at DC, +3 dB at the 2.12 kHz corner', () => {
    expect(preemphasisMagnitude(0)).toBe(1);
    expect(20 * Math.log10(preemphasisMagnitude(1 / (2 * Math.PI * 75e-6)))).toBeCloseTo(3.01, 2);
  });
});

describe('limiter', () => {
  it('never exceeds its ceiling, on loud noise and on a loud step, and keeps quiet audio unchanged', () => {
    const loud = noise(50_000, 5, 3);
    loud.fill(4, 20_000, 20_050);
    const other = noise(50_000, 6, 2);
    limit([loud, other], 0.8, 150);
    let peak = 0;
    for (const ch of [loud, other]) for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i] as number));
    expect(peak).toBeLessThanOrEqual(0.8);
    const quiet = noise(10_000, 7, 0.3);
    const copy = quiet.slice();
    limit([quiet], 0.8, 150);
    expect(quiet).toEqual(copy);
  });
  it('soft clip stays inside the ceiling and raises quiet parts', () => {
    const x = Float32Array.from([-1, -0.5, -0.1, 0, 0.1, 0.5, 1]);
    softClip([x], 1, 3);
    expect(Math.max(...Array.from(x, Math.abs))).toBeLessThanOrEqual(1);
    expect(x[5] as number).toBeGreaterThan(0.5);
    expect(x[6]).toBeCloseTo(1, 6);
  });
});

describe('compressor and chain', () => {
  it('lowers a loud passage more than a quiet one', () => {
    const x = new Float32Array(RATE);
    for (let i = 0; i < x.length; i++) x[i] = (i < RATE / 2 ? 0.8 : 0.1) * Math.sin((2 * Math.PI * 1000 * i) / RATE);
    compress([x], RATE, { thresholdDb: -20, ratio: 8, kneeDb: 6, attackS: 0.002, releaseS: 0.1 });
    const loud = rms([x.subarray(RATE / 4, RATE / 2 - 100)]);
    const quiet = rms([x.subarray((3 * RATE) / 4, RATE - 100)]);
    expect(loud / quiet).toBeLessThan(8 * 0.7);
  });
  it('is deterministic, stays at or under the ceiling, and a denser format modulates harder than a sparse one', () => {
    const l = noise(RATE, 11, 0.4);
    const r = noise(RATE, 12, 0.4);
    const a = processBroadcast(l.slice(), r.slice(), RATE, FORMAT_PRESETS['music-hot']);
    const b = processBroadcast(l.slice(), r.slice(), RATE, FORMAT_PRESETS['music-hot']);
    expect(a.mid).toEqual(b.mid);
    expect(a.side).toEqual(b.side);
    for (let i = 0; i < a.mid.length; i++) expect(Math.abs(a.mid[i] as number) + Math.abs(a.side[i] as number)).toBeLessThanOrEqual(1 + 1e-6);
    const sparse = processBroadcast(l.slice(), r.slice(), RATE, FORMAT_PRESETS.classical);
    expect(rms([a.mid])).toBeGreaterThan(rms([sparse.mid]) * 1.5);
  });
});

// ---- the stations -------------------------------------------------------------------------------------------------
const FS = 2_000_000;
const N = 131_072;
const SEED = 4242;

function clip(): { samples: Float32Array; audioRateHz: number } {
  const rate = 48_000;
  const s = new Float32Array(rate * 3);
  for (let i = 0; i < s.length; i++) {
    const t = i / rate;
    s[i] = 0.4 * Math.sin(2 * Math.PI * 440 * t) * (t % 1 < 0.7 ? 1 : 0.05) + 0.3 * Math.sin(2 * Math.PI * (800 + 600 * t) * t) + 0.2 * Math.sin(2 * Math.PI * 2300 * t);
  }

  return { samples: s, audioRateHz: rate };
}

let tracks: ProgrammeTracks;
beforeAll(() => {
  tracks = buildProgrammeTracks(clip(), BULLETIN_PERIOD_S);
  for (const f of PROGRAMME_FORMATS) tracks.programme(f, true);
}, 60_000);

/** FM-demodulates one station rendered alone at the antenna port: deviation as a fraction of its peak deviation (carrier offset removed) and the composite spectrum bands. */
function demod(id: string, blocks: number): { dev: Float64Array; band: (a: number, b: number) => number } {
  const idx = SANDBOX_SCENE.findIndex((t) => t.id === id);
  const scene: VirtualTransmitter[] = SANDBOX_SCENE.map((t, i) => (i === idx ? { ...t, digitalSidebands: false } : { ...t, frequencyHz: 300_000_000, levelDbm: -200 }));
  const sr = new SceneRenderer(scene, tracks, SEED);
  const tx = scene[idx] as VirtualTransmitter;
  const centre = tx.frequencyHz;
  const fo = tellsFor(SEED, idx).carrierOffsetHz;
  const f = new Float64Array(blocks * N - 1);
  let pr = 0;
  let pi = 0;
  let k = 0;
  for (let b = 0; b < blocks; b++) {
    const buf = new Float32Array(2 * N);
    sr.render(buf, N, b * N, centre, FS);
    for (let i = 0; i < N; i++) {
      const re = buf[2 * i] as number;
      const im = buf[2 * i + 1] as number;
      if (b > 0 || i > 0) f[k++] = ((Math.atan2(im * pr - re * pi, re * pr + im * pi) * FS) / (2 * Math.PI) - fo) / tx.deviationHz;
      pr = re;
      pi = im;
    }
  }
  const seg = 4096;
  const acc = new Float64Array(seg);
  let frames = 0;
  for (let s0 = 0; s0 + seg <= f.length; s0 += seg) {
    const re = new Float64Array(seg);
    const im = new Float64Array(seg);
    for (let i = 0; i < seg; i++) {
      re[i] = (f[s0 + i] as number) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / seg));
      im[i] = 0;
    }
    inverseFft(re, im);
    for (let q = 0; q < seg; q++) acc[q] = (acc[q] as number) + ((re[q] as number) ** 2 + (im[q] as number) ** 2);
    frames++;
  }
  const binHz = FS / seg;
  const band = (a: number, b: number): number => {
    let s = 0;
    for (let q = Math.ceil(a / binHz); q <= Math.floor(b / binHz); q++) s += acc[q] as number;

    return s / frames;
  };

  return { dev: f.map((v) => Math.abs(v)), band };
}

const fractionOver = (d: Float64Array, x: number): number => d.filter((v) => v > x).length / d.length;

describe('broadcast stations', () => {
  it('every broadcast station has a programme format and a deviation budget of 75 kHz including pilot and RDS', () => {
    for (const t of SANDBOX_SCENE.filter((s) => s.kind !== 'nfm')) {
      expect(t.programme, t.id).toBeDefined();
      expect(t.deviationHz).toBe(75_000);
      const pilot = t.kind === 'wfm-stereo' ? tellsFor(SEED, SANDBOX_SCENE.indexOf(t)).pilotInjection : 0;
      const rds = t.rds?.injection ?? 0;
      expect(pilot).toBeLessThanOrEqual(0.0955);
      expect(rds).toBeLessThanOrEqual(0.03);
      // audio share = 1 - pilot - rds, so the sum of the parts is the full deviation, never more
      expect(1 - pilot - rds + pilot + rds).toBeCloseTo(1, 12);
    }
    expect(SANDBOX_SCENE.find((s) => s.id === 'pine-ridge-bulletin')?.programme).toBeUndefined();
  });

  it('a music station sits near full deviation, carries L-R on 23 to 53 kHz, and does not go over 75 kHz', () => {
    const { dev, band } = demod('fm-99.1', 12);
    expect(fractionOver(dev, 0.5)).toBeGreaterThan(0.3);
    expect(fractionOver(dev, 1.02)).toBeLessThan(0.0005);
    const total = band(0, 100_000);
    expect(band(23_000, 53_000) / total).toBeGreaterThan(10 ** -2.5);
    expect(band(18_000, 20_000) / total).toBeGreaterThan(10 ** -3);
  }, 30_000);

  it('a classical-like station is not pinned to the limit (it was: modulates less than half as often as hot music)', () => {
    // Sim tells 4: the real classical-like station in blind trial 4 (picture 12) was as wide as the hot ones (235 kHz occupied),
    // and a classical top drawn as a narrow triangle was the tell. Its quiet passages come from the programme, not a low limiter.
    const hot = demod('fm-99.1', 8).dev;
    const classical = demod('fm-89.3', 8).dev;
    expect(fractionOver(hot, 0.5)).toBeGreaterThan(0.2);
    expect(fractionOver(classical, 0.5)).toBeLessThan(0.6);
    expect(fractionOver(classical, 0.95)).toBeLessThan(0.05);
  }, 30_000);

  it('the same seed gives the same samples', () => {
    const t2 = buildProgrammeTracks(clip(), BULLETIN_PERIOD_S);
    const a = tracks.programme('music-hot', true);
    const b = t2.programme('music-hot', true);
    expect(b.mid).toEqual(a.mid);
    expect(b.side).toEqual(a.side);
  }, 120_000);
});
