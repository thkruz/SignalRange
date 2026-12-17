/**
 * @file db-convert - dB, linear and watt conversions for the ham layer, through rftk
 * @description Thin guards over the rftk conversions that keep the older edge behaviour where rftk throws
 * (NaN, +Infinity, negative power). Plain arithmetic otherwise; no ham types, so any ham file can import it.
 */

import { dbToLinearPower, linearPowerToDb } from '@app/utils/rftk-db';
import { wattsToDbm } from '@rftk';

/** Power ratio to dB through rftk; edge cases as in `linearPowerToDb`. */
export const powerRatioToDbSafe = linearPowerToDb;
/** dB to power ratio through rftk; NaN passes through. */
export const dbToPowerRatioSafe = dbToLinearPower;
/** Transmit power in W to dBm, floored at 1 microwatt so a keyed-off radio is not -Infinity. NaN and +Infinity pass through. */
export function txPowerDbm(watts: number): number {
  const w = Math.max(watts, 1e-6);

  return Number.isFinite(w) ? wattsToDbm(w) : w;
}
export const dbmToMw = dbToPowerRatioSafe;
export const mwToDbm = powerRatioToDbSafe;
