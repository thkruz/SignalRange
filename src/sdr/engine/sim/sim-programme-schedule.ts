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
  classical: { itemS: 130, probA: 0.6, levelDb: 9, phraseDb: 3.5, gapProb: 0.9, gapS: [3.6, 5.5], talkProb: 0, talkS: [0, 0] },
  talk: { itemS: 40, probA: 0.8, levelDb: 3, phraseDb: 2, gapProb: 0.55, gapS: [0.3, 0.7], talkProb: 0, talkS: [0, 0] },
};

const PHRASE_S = 4;
/**
 * Item changes are cross-fades of 1.6 s and the edges of a gap or a talk break take 1.2 s (they were 0.5 and 0.3 s:
 * the occupied bandwidth followed the gain, so the waterfall showed two bandwidths with a step between them, as the
 * fourth blind trial saw at 97.7 MHz). Station processing rides gain, so item and phrase level changes are scaled by `AGC_RIDE` (loudness stays nearly
 * constant, as it does on air).
 */
const CROSSFADE_S = 1.6;
const EDGE_S = 1.2;
/** Speech pauses are quick: a talk station's gaps and edges are not stretched. */
const EDGE_TALK_S = 0.4;
/** Level flutter, dB (never above the item's level): the programme's own short-term dynamics every 0.35 s, smoothly interpolated. */
const FLUTTER_DB: Record<ProgrammeFormat, number> = { 'music-hot': 0.3, 'music-soft': 0.4, classical: 4, talk: 4 };
/**
 * Step of the flutter, s. Classical: notes and bow strokes every 0.12 s, 4 dB deep (sim-tells-5: at 0.35 s and 0.15 dB the
 * classical station's edges moved 1.5 to 2.5 kHz from one waterfall row to the next, real stations 5 to 16 kHz; edge
 * roughness, mean row step over the spread, 0.13 and 0.25 against 0.53 to 0.96 on six real stations).
 */
const FLUTTER_S: Record<ProgrammeFormat, number> = { 'music-hot': 0.35, 'music-soft': 0.35, classical: 0.12, talk: 0.35 };
/**
 * How far a gap takes the programme down. Music and classical gaps are silence (between items and movements); a talk
 * station's pause between segments is not dead air: the processor's AGC releases and lifts room tone, breaths and the bed,
 * so the composite narrows but never collapses to a bare carrier (blind trial 4: 10 percent of the simulated talk rows
 * were under 20 kHz wide, all at gain 0; real stations 0 to 2.5 percent). Sim-tells-7b: the classical station's gap took 3.6 to
 * 5.5 s of silence and the swell 12 dB; over 3600 s of its schedule 20 s windows held up to 79 percent of rows with the carrier
 * more than 6 dB over the plateau (p99 63), the real stations' worst capture 18 percent over 6 dB, 8 over 12, 2 over 20. A
 * classical station's AGC and room tone also fill a movement break, so the gap takes half the level and the swell is 7 dB deep
 * (p99 of windows 14 percent over 6 dB, worst 18).
 */
const GAP_DEPTH: Record<ProgrammeFormat, number> = { 'music-hot': 1, 'music-soft': 1, classical: 0.5, talk: 0.6 };
/** Hot music already varies by 3.7 dB at most, so it keeps its levels. With gain riding the other formats' loudest items sit near full gain, and the processed tracks plus the composite's other parts reach 1.07 of the deviation limit there (measured: 0.985 gave 1.0013). */
const HEADROOM: Record<ProgrammeFormat, number> = { 'music-hot': 1, 'music-soft': 0.97, classical: 0.97, talk: 1 };
/**
 * Share of an item's or phrase's level change that gets through the station's gain riding, by format. These gains act after
 * the processor, so riding them lowered the deviation ceiling (sim tells 4: the classical station's slow deviation was 6.7 kHz
 * RMS against 15.8 for hot music, a triangle top by Woodward's theorem). On air the AGC sits before the limiter, so the
 * processed level stays near full and the loudness change shows in the programme's own dynamics instead.
 */
const AGC_RIDE: Record<ProgrammeFormat, number> = { 'music-hot': 0.3, 'music-soft': 0.12, classical: 0.04, talk: 0.05 };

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
const gate = (t: number, start: number, end: number, edge: number): number => smooth(clamp01((t - start) / edge)) * smooth(clamp01((end - t) / edge));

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

/**
 * Slow swell of the programme's loudness, dB below the item's level, by format: the occupied width of a classical station
 * breathes over seconds (quiet passages narrow to a peak near the carrier, loud ones fill out). Until sim-tells-5 this was
 * two sines (7.3 and 12.7 s), which the fifth blind trial read as "unusually smooth, coordinated movement of both edges"
 * (an hourglass; two views minutes apart looked alike). It is now a seeded run of passages of 3 to 9 s, each at its own
 * depth (`u^2`, so most sit near full and a few go deep, a fifth stay at full), that comes in quickly when the music gets
 * louder (`BREATH_ATTACK_S`) and dies away slowly when it gets quieter (`BREATH_RELEASE_S`), at irregular times.
 * Other formats keep their processors' evenness.
 */
const BREATH_DB: Record<ProgrammeFormat, number> = { 'music-hot': 0, 'music-soft': 0, classical: 7, talk: 0 };
const BREATH_CELL_S = 6;
const BREATH_ATTACK_S = 0.8;
const BREATH_RELEASE_S = 2.2;

function breathStart(seed: number, k: number): number {
  return (k + (unitHash(seed, k, 31) - 0.5)) * BREATH_CELL_S;
}

function breathLevel(seed: number, k: number): number {
  const u = unitHash(seed, k, 32);

  return u < 0.2 ? 0 : ((u - 0.2) / 0.8) ** 2;
}

function breathDb(format: ProgrammeFormat, seed: number, t: number): number {
  const depth = BREATH_DB[format];

  return depth === 0 ? 0 : passageDb(seed, t, depth);
}

/** The passages of a programme at time `t`, 0 down to `-depthDb` dB (see `BREATH_DB`; also the distant neighbours' programme level). */
export function passageDb(seed: number, t: number, depthDb: number): number {
  let k = Math.floor(t / BREATH_CELL_S);
  if (t < breathStart(seed, k)) {
    k--;
  } else if (t >= breathStart(seed, k + 1)) {
    k++;
  }
  const from = breathLevel(seed, k - 1);
  const to = breathLevel(seed, k);
  // Louder (less depth): a quick attack; quieter: a slow release
  const len = to < from ? BREATH_ATTACK_S : BREATH_RELEASE_S;
  const x = smooth(clamp01((t - breathStart(seed, k)) / len));

  return -depthDb * (from + (to - from) * x);
}

function item(format: ProgrammeFormat, p: ScheduleParams, seed: number, i: number, t: number, out: ScheduleGains, weight: number): void {
  const start = boundary(p, seed, i);
  const end = boundary(p, seed, i + 1);
  const len = end - start;
  const phraseN = Math.floor(t / PHRASE_S);
  const f = smooth(t / PHRASE_S - phraseN);
  const phraseDb = -p.phraseDb * ((1 - f) * unitHash(seed, phraseN, 5) + f * unitHash(seed, phraseN + 1, 5));
  const fN = Math.floor(t / FLUTTER_S[format]);
  const fF = smooth(t / FLUTTER_S[format] - fN);
  const flutterDb = -FLUTTER_DB[format] * ((1 - fF) * unitHash(seed, fN, 12) + fF * unitHash(seed, fN + 1, 12));
  const g0 = HEADROOM[format] * 10 ** ((AGC_RIDE[format] * (-p.levelDb * unitHash(seed, i, 3) + phraseDb) + flutterDb + breathDb(format, seed, t)) / 20);
  let g = g0;
  if (p.gapProb > 0 && unitHash(seed, i, 6) < p.gapProb) {
    const gapLen = p.gapS[0] + (p.gapS[1] - p.gapS[0]) * unitHash(seed, i, 7);
    const gapStart = start + len * (0.15 + 0.7 * unitHash(seed, i, 8));
    g *= 1 - GAP_DEPTH[format] * gate(t, gapStart, gapStart + gapLen, format === 'talk' ? EDGE_TALK_S : EDGE_S);
  }
  let talk = 0;
  if (p.talkProb > 0 && unitHash(seed, i, 9) < p.talkProb) {
    const tLen = p.talkS[0] + (p.talkS[1] - p.talkS[0]) * unitHash(seed, i, 10);
    const tStart = start + (len - tLen) * (0.1 + 0.8 * unitHash(seed, i, 11));
    talk = gate(t, tStart, tStart + tLen, EDGE_S);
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
    item(format, p, seed, i, tS, out, w);
    item(format, p, seed, i - 1, tS, out, 1 - w);
  } else if (tS > s1 - CROSSFADE_S / 2) {
    const w = clamp01((tS - s1) / CROSSFADE_S + 0.5);
    item(format, p, seed, i + 1, tS, out, w);
    item(format, p, seed, i, tS, out, 1 - w);
  } else {
    item(format, p, seed, i, tS, out, 1);
  }

  return out;
}
