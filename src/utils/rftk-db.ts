/**
 * dB and linear-power conversions for live simulation code: rftk's `dbToPowerRatio` and `powerRatioToDb`, with the
 * edge cases the live models rely on kept as they were with plain `10 ** (x / 10)` and `10 * Math.log10(x)`.
 * rftk throws on a NaN level and on a negative or non-finite ratio; a live model must not stop a frame on those,
 * so NaN propagates and +Infinity passes through here.
 */
import { dbToFieldRatio, dbToPowerRatio, fieldRatioToDb, powerRatioToDb } from '@rftk';

/** Level in dB (dBm gives mW, dBW gives W) to a linear power; NaN stays NaN, -Infinity gives 0. */
export function dbToLinearPower(levelDb: number): number {
  return Number.isNaN(levelDb) ? Number.NaN : dbToPowerRatio(levelDb);
}

/** Linear power to dB with the `Math.log10` edge cases: 0 gives -Infinity, +Infinity stays, NaN or negative gives NaN. */
export function linearPowerToDb(ratio: number): number {
  if (ratio >= 0 && Number.isFinite(ratio)) {
    return powerRatioToDb(ratio);
  }

  return ratio === Number.POSITIVE_INFINITY ? ratio : Number.NaN;
}

/** Level in dB to a linear amplitude (20 log10 form); NaN stays NaN, -Infinity gives 0. */
export function dbToLinearAmplitude(levelDb: number): number {
  return Number.isNaN(levelDb) ? Number.NaN : dbToFieldRatio(levelDb);
}

/** Linear amplitude to dB (20 log10) with the `Math.log10` edge cases: 0 gives -Infinity, +Infinity stays, NaN or negative gives NaN. */
export function linearAmplitudeToDb(ratio: number): number {
  if (ratio >= 0 && Number.isFinite(ratio)) {
    return fieldRatioToDb(ratio);
  }

  return ratio === Number.POSITIVE_INFINITY ? ratio : Number.NaN;
}
