import * as fx from '@app/ham/instruments/fixtures/synthetic-networks';
import { importNetworkFile } from '@app/ham/instruments/import-network-file';
import type { NetworkMeasurement } from '@app/ham/instruments/network-measurement';
import type { dBm, Hertz } from '@app/types';
import type { Channel } from '@rftk/network';
import expectedJson from './fixtures/two-tone-expected.json';

export interface ExpectedRow {
  fHz: number;
  s21Db: number | null;
  s12Db: number | null;
  s11Mag: number;
  s22Mag: number;
}
export const expected = expectedJson as Record<string, ExpectedRow[]>;

export const FIXTURE_NAMES = Object.keys(expected);
export const ALL4: readonly Channel[] = ['s11', 's21', 's12', 's22'];
export const FORWARD_ONLY: readonly Channel[] = ['s11', 's21'];
export const IMPORTED_AT = '2026-12-18T10:00:00Z';

export const hz = (n: number): Hertz => n as Hertz;
export const dbm = (n: number): dBm => n as dBm;

/** Imports a synthetic fixture with its channels declared (forward-only for the one-path file). */
export function loadFixture(name: string, measured?: readonly Channel[] | 'undeclared'): NetworkMeasurement {
  const text = (fx as Record<string, string>)[name];
  if (text === undefined) {
    throw new Error(`no fixture ${name}`);
  }
  const channels = measured === 'undeclared' ? undefined : (measured ?? (name === 'SYNTHETIC_ONE_PATH_S2P' ? FORWARD_ONLY : ALL4));
  const r = importNetworkFile({
    text,
    format: { kind: 'touchstone', portCount: 2 },
    ...(channels ? { measuredChannels: channels } : {}),
    importedAtIso: IMPORTED_AT,
    instrument: { model: 'synthetic' },
  });
  if (r.ok === false) {
    throw new Error(`fixture import failed: ${r.message}`);
  }
  return r.measurement;
}

/** Small seeded PRNG (mulberry32) for table-style property tests: fast-check is not a dependency of this app. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
