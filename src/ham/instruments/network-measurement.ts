/**
 * A network trace plus its provenance envelope, and the only module that converts between the library's plain numbers
 * (with unit suffixes in their names) and the app's branded types from `src/types.ts`.
 */
import { type Channel, isNetworkTrace, type NetworkTrace, type TwoPortSSample, twoPortSAt } from '@rftk/network';
import type { dB, dBm, Hertz } from '../../types';
import { type MeasurementEnvelope, validateMeasurementEnvelope } from './contracts';

export interface NetworkMeasurement {
  readonly envelope: MeasurementEnvelope;
  readonly trace: NetworkTrace;
}

export type NetworkMeasurementResult = { readonly ok: true; readonly measurement: NetworkMeasurement } | { readonly ok: false; readonly errors: readonly string[] };

/** Unit adapters: the single place where plain numbers become branded values and back. */
export const units = {
  hertz: (hz: number): Hertz => hz as Hertz,
  dbm: (v: number): dBm => v as dBm,
  db: (v: number): dB => v as dB,
  toHz: (f: Hertz): number => f as number,
  toDbm: (p: dBm): number => p as number,
  toDb: (v: dB): number => v as number,
} as const;

/** Frequencies of the measured grid as branded Hertz. */
export function gridHertz(m: NetworkMeasurement): readonly Hertz[] {
  return m.trace.frequenciesHz.map((f) => units.hertz(f));
}

export function presentChannels(m: NetworkMeasurement): readonly Channel[] {
  return m.trace.presentChannels;
}

/** Wraps a trace made by the library with a validated envelope. Nothing is defaulted. */
export function createNetworkMeasurement(trace: unknown, envelope: unknown): NetworkMeasurementResult {
  const errors: string[] = [];
  if (!isNetworkTrace(trace)) {
    errors.push('trace: not a NetworkTrace made by @rftk/network');
  }
  const v = validateMeasurementEnvelope(envelope);
  if (v.ok === false) {
    errors.push(...v.errors);
  }
  if (errors.length > 0 || v.ok === false || !isNetworkTrace(trace)) {
    return { ok: false, errors };
  }
  return { ok: true, measurement: Object.freeze({ envelope: v.value, trace }) };
}

export type FourTermRefusalCode = 'channels-absent' | 'channels-undeclared' | 'four-term-refused';

export type FourTermResult = { readonly ok: true; readonly sample: TwoPortSSample } | { readonly ok: false; readonly code: FourTermRefusalCode; readonly message: string };

/**
 * The four-term S matrix at an exact grid frequency, or the library's refusal as a typed result. The library decides;
 * this function only labels the reason from the trace's own flags.
 */
export function fourTermSampleAt(m: NetworkMeasurement, frequency: Hertz): FourTermResult {
  try {
    return { ok: true, sample: twoPortSAt(m.trace, units.toHz(frequency)) };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const allPresent = (['s11', 's21', 's12', 's22'] as const).every((c) => m.trace.presentChannels.includes(c));
    const code: FourTermRefusalCode = !allPresent ? 'channels-absent' : !m.trace.channelsDeclared ? 'channels-undeclared' : 'four-term-refused';
    return { ok: false, code, message };
  }
}
