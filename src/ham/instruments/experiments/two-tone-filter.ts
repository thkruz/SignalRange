/**
 * Headless two-tone filter exercise (Phase 54a). Two tones, each with a frequency and a level in dBm, are passed
 * through a measured two-port network. Each tone is treated on its own: matched source and load, small signal, the
 * loss taken from the network at the tone's own frequency, which must be a measured grid point (no interpolation, no
 * extrapolation, no nearest point).
 *
 * This exercise makes NO intermodulation claim. It does not model compression, mixing products, noise or mismatch;
 * the two outputs are independent. A transmission null (|S21| = 0) is reported as "no measurable transmission", never
 * as a finite level and never as minus infinity.
 *
 * Pure: no DOM, no I/O, no clock.
 */
import { applyTwoTones, type Channel, frequenciesMatch, insertionLoss, sampleAt } from '@rftk/network';
import type { dB, dBm, Hertz } from '../../../types';
import { type NetworkMeasurement, units } from '../network-measurement';

export const NO_TRANSMISSION_TEXT = 'no measurable transmission';
export const MIN_TONE_LEVEL_DBM = -150;
export const MAX_TONE_LEVEL_DBM = 30;

export type Direction = 'forward' | 'reverse';

export interface Tone {
  readonly frequency: Hertz;
  readonly level: dBm;
}

export type RefusalCode =
  | 'frequency-not-finite'
  | 'frequency-not-positive'
  | 'level-not-finite'
  | 'level-out-of-range'
  | 'channel-absent'
  | 'below-measured-grid'
  | 'above-measured-grid'
  | 'between-measured-points'
  | 'point-invalid'
  | 'network-refused';

export interface Refusal {
  readonly code: RefusalCode;
  /** Which tone caused it, when one did. */
  readonly tone?: 'A' | 'B';
  readonly message: string;
}

export type ToneOutcome =
  | { readonly kind: 'level'; readonly frequency: Hertz; readonly input: dBm; readonly output: dBm; readonly insertionLoss: dB }
  | { readonly kind: 'no-measurable-transmission'; readonly frequency: Hertz; readonly input: dBm; readonly text: typeof NO_TRANSMISSION_TEXT };

export type TwoToneResult =
  | { readonly ok: true; readonly direction: Direction; readonly channel: Channel; readonly toneA: ToneOutcome; readonly toneB: ToneOutcome }
  | { readonly ok: false; readonly refusal: Refusal };

const refuse = (code: RefusalCode, message: string, tone?: 'A' | 'B'): TwoToneResult => ({
  ok: false,
  refusal: tone === undefined ? { code, message } : { code, tone, message },
});

type Located = { readonly index: number } | { readonly code: 'below-measured-grid' | 'above-measured-grid' | 'between-measured-points' };

/** Exact grid lookup within the library's matching tolerance; otherwise says where the frequency fell. */
function locate(grid: readonly number[], f: number): Located {
  for (let i = 0; i < grid.length; i++) {
    if (frequenciesMatch(f, grid[i] as number)) {
      return { index: i };
    }
  }
  if (f < (grid[0] as number)) {
    return { code: 'below-measured-grid' };
  }
  if (f > (grid[grid.length - 1] as number)) {
    return { code: 'above-measured-grid' };
  }
  return { code: 'between-measured-points' };
}

function checkTone(t: Tone, name: 'A' | 'B'): TwoToneResult | undefined {
  const f = units.toHz(t.frequency);
  const p = units.toDbm(t.level);
  if (typeof f !== 'number' || !Number.isFinite(f)) {
    return refuse('frequency-not-finite', `Tone ${name}: the frequency is not a finite number.`, name);
  }
  if (f <= 0) {
    return refuse('frequency-not-positive', `Tone ${name}: the frequency must be above 0 Hz.`, name);
  }
  if (typeof p !== 'number' || !Number.isFinite(p)) {
    return refuse('level-not-finite', `Tone ${name}: the level is not a finite number.`, name);
  }
  if (p < MIN_TONE_LEVEL_DBM || p > MAX_TONE_LEVEL_DBM) {
    return refuse('level-out-of-range', `Tone ${name}: the level must be between ${MIN_TONE_LEVEL_DBM} and ${MAX_TONE_LEVEL_DBM} dBm.`, name);
  }
  return undefined;
}

/**
 * Runs the exercise. `forward` uses S21 (drive port 1, read port 2) through the library's two-tone helper; `reverse`
 * uses S12 and is never taken from S21.
 */
export function runTwoToneExercise(m: NetworkMeasurement, toneA: Tone, toneB: Tone, direction: Direction = 'forward'): TwoToneResult {
  const badA = checkTone(toneA, 'A');
  if (badA) {
    return badA;
  }
  const badB = checkTone(toneB, 'B');
  if (badB) {
    return badB;
  }
  const channel: Channel = direction === 'forward' ? 's21' : 's12';
  if (!m.trace.presentChannels.includes(channel)) {
    return refuse('channel-absent', `This measurement has no ${channel.toUpperCase()} data; nothing is assumed in its place.`);
  }
  const grid = m.trace.frequenciesHz;
  const tones: ReadonlyArray<readonly ['A' | 'B', Tone]> = [
    ['A', toneA],
    ['B', toneB],
  ];
  for (const [name, t] of tones) {
    const at = locate(grid, units.toHz(t.frequency));
    if (!('index' in at)) {
      const where = { 'below-measured-grid': 'below', 'above-measured-grid': 'above', 'between-measured-points': 'between points of' }[at.code];
      return refuse(at.code, `Tone ${name} is ${where} the measured frequencies. Only measured points are used: no interpolation or extrapolation.`, name);
    }
    const v = m.trace.validity[at.index];
    if (v && v.valid === false) {
      return refuse('point-invalid', `Tone ${name}: the measured point is flagged invalid (${v.reason}).`, name);
    }
  }
  try {
    if (direction === 'forward') {
      const r = applyTwoTones(m.trace, {
        wantedHz: units.toHz(toneA.frequency),
        wantedDbm: units.toDbm(toneA.level),
        interfererHz: units.toHz(toneB.frequency),
        interfererDbm: units.toDbm(toneB.level),
      });
      const build = (t: Tone, tr: typeof r.wanted): ToneOutcome =>
        tr.kind === 'null'
          ? { kind: 'no-measurable-transmission', frequency: t.frequency, input: t.level, text: NO_TRANSMISSION_TEXT }
          : { kind: 'level', frequency: t.frequency, input: t.level, output: units.dbm(tr.outputDbm), insertionLoss: units.db(-tr.gainDb) };
      return { ok: true, direction, channel, toneA: build(toneA, r.wanted), toneB: build(toneB, r.interferer) };
    }
    const build = (t: Tone): ToneOutcome => {
      const il = insertionLoss(sampleAt(m.trace, channel, units.toHz(t.frequency)));
      return il.kind === 'null'
        ? { kind: 'no-measurable-transmission', frequency: t.frequency, input: t.level, text: NO_TRANSMISSION_TEXT }
        : { kind: 'level', frequency: t.frequency, input: t.level, output: units.dbm(units.toDbm(t.level) - il.db), insertionLoss: units.db(il.db) };
    };
    return { ok: true, direction, channel, toneA: build(toneA), toneB: build(toneB) };
  } catch (e) {
    return refuse('network-refused', e instanceof Error ? e.message : String(e));
  }
}

const mhz = (f: Hertz): string => `${(units.toHz(f) / 1e6).toFixed(3)} MHz`;

function describeTone(name: string, o: ToneOutcome): string {
  const head = `Tone ${name} (${mhz(o.frequency)}, ${units.toDbm(o.input).toFixed(1)} dBm)`;
  return o.kind === 'level'
    ? `${head} comes out at ${units.toDbm(o.output).toFixed(1)} dBm after ${units.toDb(o.insertionLoss).toFixed(1)} dB of insertion loss.`
    : `${head}: ${NO_TRANSMISSION_TEXT}.`;
}

/** Plain strings a bench face can show. No DOM, no formatting markup. */
export function describeResult(r: TwoToneResult): readonly string[] {
  if (r.ok === false) {
    return [`Not computed: ${r.refusal.message}`];
  }
  const lines = [describeTone('A', r.toneA), describeTone('B', r.toneB)];
  if (r.toneA.kind === 'level' && r.toneB.kind === 'level') {
    const d = units.toDb(r.toneB.insertionLoss) - units.toDb(r.toneA.insertionLoss);
    if (Math.abs(d) < 0.05) {
      lines.push('Both tones were attenuated by the same amount.');
    } else if (d > 0) {
      lines.push(`Tone B was attenuated ${d.toFixed(1)} dB more than tone A.`);
    } else {
      lines.push(`Tone A was attenuated ${(-d).toFixed(1)} dB more than tone B.`);
    }
  } else if (r.toneA.kind === 'level') {
    lines.push('Tone B was blocked completely.');
  } else if (r.toneB.kind === 'level') {
    lines.push('Tone A was blocked completely.');
  } else {
    lines.push('Both tones were blocked completely.');
  }
  lines.push('Each tone is treated on its own: this exercise does not model intermodulation.');
  return lines;
}
