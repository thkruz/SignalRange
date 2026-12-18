/**
 * What a station is playing at time t: a seeded schedule over the station's loops, evaluated from the absolute time
 * only (no state, so any block size gives the same gains).
 *
 * Why: the processed programme of a station is a loop of some seconds, which would show as the same row-to-row
 * pattern in a waterfall again and again. The schedule plays "items" (songs, or a bulletin and a music bed) of seeded,
 * uneven length, each with its own source loop (A or B, different lengths), its own level, phrase-by-phrase level
 * changes, an occasional silent gap, and in the music formats an occasional talk break over ducked music. Two loops
 * of different length, a level that is never the same twice and boundaries on a seeded, jittered grid mean no window
 * of the output repeats in any practical time (the period is the product of the item hash space; see the test, which
 * hashes ten minutes of windows).
 *
 * Gains never sum above 1 at any time (the sources are already processed to the limit), so the composite still stays
 * within the peak deviation.
 */
import type { ProgrammeFormat } from './sim-programme-formats';

export interface ScheduleParams {
  /** Mean item length, s (boundaries jitter by up to +-25 percent). */
  itemS: number;
  /** Probability that an item plays loop A rather than loop B. */
  probA: number;
  /** Item level range below full, dB (each item draws its own). */
  levelDb: number;
  /** Phrase-to-phrase level range, dB (a phrase is 4 s). */
  phraseDb: number;
  /** Probability an item holds a silent gap, and its length range, s. */
  gapProb: number;
  gapS: readonly [number, number];
  /** Probability an item holds a talk break over ducked music, and its length range, s. */
  talkProb: number;
  talkS: readonly [number, number];
}

export const SCHEDULE_PARAMS: Record<ProgrammeFormat, ScheduleParams> = {
  'music-hot': { itemS: 32, probA: 0.55, levelDb: 2.5, phraseDb: 1.2, gapProb: 0, gapS: [0, 0], talkProb: 0.3, talkS: [6, 11] },
  'music-soft': { itemS: 45, probA: 0.55, levelDb: 4, phraseDb: 2, gapProb: 0.1, gapS: [1.2, 2], talkProb: 0.35, talkS: [7, 14] },
  classical: { itemS: 130, probA: 0.6, levelDb: 9, phraseDb: 3.5, gapProb: 0.9, gapS: [1.5, 3], talkProb: 0, talkS: [0, 0] },
  talk: { itemS: 40, probA: 0.8, levelDb: 3, phraseDb: 2, gapProb: 0.55, gapS: [0.8, 2], talkProb: 0, talkS: [0, 0] },
};

const PHRASE_S = 4;
const CROSSFADE_S = 0.5;
const EDGE_S = 0.3;

/** Unit hash of (seed, a, b) in [0, 1). */
export function unitHash(seed: number, a: number, b: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(b + 0x165667b1, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;

  return (h >>> 0) / 4294967296;
}

const smooth = (x: number): number => x * x * (3 - 2 * x);
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Trapezoid with smooth edges: 1 between start and end, 0 outside, edges EDGE_S long. */
const gate = (t: number, start: number, end: number): number => smooth(clamp01((t - start) / EDGE_S)) * smooth(clamp01((end - t) / EDGE_S));

export interface ScheduleGains {
  a: number;
  b: number;
  c: number;
}

function boundary(p: ScheduleParams, seed: number, k: number): number {
  return (k + 0.5 * (unitHash(seed, k, 1) - 0.5)) * p.itemS;
}

function itemIndex(p: ScheduleParams, seed: number, t: number): number {
  const k = Math.floor(t / p.itemS);

  return t < boundary(p, seed, k) ? k - 1 : k;
}

function item(p: ScheduleParams, seed: number, i: number, t: number, out: ScheduleGains, weight: number): void {
  const start = boundary(p, seed, i);
  const end = boundary(p, seed, i + 1);
  const len = end - start;
  const phraseN = Math.floor(t / PHRASE_S);
  const f = smooth(t / PHRASE_S - phraseN);
  const phraseDb = -p.phraseDb * ((1 - f) * unitHash(seed, phraseN, 5) + f * unitHash(seed, phraseN + 1, 5));
  let g = 10 ** ((-p.levelDb * unitHash(seed, i, 3) + phraseDb) / 20);
  if (p.gapProb > 0 && unitHash(seed, i, 6) < p.gapProb) {
    const gapLen = p.gapS[0] + (p.gapS[1] - p.gapS[0]) * unitHash(seed, i, 7);
    const gapStart = start + len * (0.15 + 0.7 * unitHash(seed, i, 8));
    g *= 1 - gate(t, gapStart, gapStart + gapLen);
  }
  let talk = 0;
  if (p.talkProb > 0 && unitHash(seed, i, 9) < p.talkProb) {
    const tLen = p.talkS[0] + (p.talkS[1] - p.talkS[0]) * unitHash(seed, i, 10);
    const tStart = start + (len - tLen) * (0.1 + 0.8 * unitHash(seed, i, 11));
    talk = gate(t, tStart, tStart + tLen);
  }
  const music = g * (1 - 0.82 * talk);
  if (unitHash(seed, i, 2) < p.probA) {
    out.a += weight * music;
  } else {
    out.b += weight * music;
  }
  out.c += weight * 0.78 * talk;
}

/** Gains of loop A, loop B and the talk track at time `tS` (seconds of programme time) for a station seed. */
export function scheduleGains(format: ProgrammeFormat, seed: number, tS: number, out: ScheduleGains = { a: 0, b: 0, c: 0 }): ScheduleGains {
  const p = SCHEDULE_PARAMS[format];
  out.a = 0;
  out.b = 0;
  out.c = 0;
  const i = itemIndex(p, seed, tS);
  const s0 = boundary(p, seed, i);
  const s1 = boundary(p, seed, i + 1);
  if (tS < s0 + CROSSFADE_S / 2) {
    const w = clamp01((tS - s0) / CROSSFADE_S + 0.5);
    item(p, seed, i, tS, out, w);
    item(p, seed, i - 1, tS, out, 1 - w);
  } else if (tS > s1 - CROSSFADE_S / 2) {
    const w = clamp01((tS - s1) / CROSSFADE_S + 0.5);
    item(p, seed, i + 1, tS, out, w);
    item(p, seed, i, tS, out, 1 - w);
  } else {
    item(p, seed, i, tS, out, 1);
  }

  return out;
}
