/**
 * @file The one FM voice intelligibility model, used by the simulation (reception, captions, objectives)
 * and by the receiver audio estimate. SINAD is fitted to what FmReceiverCore actually produces, and
 * intelligibility is a documented monotone function of that SINAD, so what the learner reads agrees
 * with what the learner hears.
 *
 * SINAD model (all in dB, combined as powers):
 * - Distortion, per side of the receive filter. r = distance from the carrier to the filter edge on
 *   that side (W/2 - |offset| and W/2 + |offset|), x = (r - BETA * fa) / deviation,
 *   SINAD_side = A + B x + C / (1 + e^-(x - XC)/S). The step at XC (about 0.65 of peak deviation) is
 *   where the loud syllables start to fall outside the filter skirt. The two sides combine as
 *   (sum 10^(-SINAD_side / 10P))^P: P > 1 because a centred narrow filter clips both deviation peaks
 *   of the same syllables, which costs about 5 dB rather than the 3 dB of independent powers.
 * - Noise: SINAD_noise = C/N0 - K + 20 log10(dev / 5 kHz) - 10 log10(fa / 3 kHz)
 *   minus an FM threshold term exp((CT - CNR) / TQ), CNR = C/N0 - 10 log10(W).
 *
 * Fit: 174 renders of the 15 s reference bulletin (width 3-25 kHz, offset 0-10 kHz, C/N0 44-80 dB-Hz,
 * deviation 2.5/3.5/5 kHz, fa = 3 kHz), Nelder-Mead with the 0-20 dB SINAD region weighted three times.
 * Mean abs error 0.69 dB SINAD, RMS 1.44 dB; centred widths 3-25 kHz within 1.4 dB. The largest
 * errors are offsets that put the carrier at the filter edge (measured cliffs of -20 to -40 dB are
 * predicted near the -5 dB floor; both map to intelligibility 0). Audio bandwidth other than 3 kHz
 * is extrapolated, not fitted.
 *
 * Intelligibility from SINAD (chosen, not a listening test; anchored to A's objective metrics):
 * a logistic centred on 10 dB with a 2 dB scale, rescaled so that SINAD <= 4 dB gives exactly 0 and
 * SINAD >= 20 dB gives exactly 1. 12 dB SINAD (the receiver sensitivity reference: readable through
 * noise) gives 0.72; the 6 kHz filter (measured 8.6-9.1 dB, correlation 0.94) gives about 0.35;
 * the 3 kHz filter (3 dB, correlation 0.82) gives 0. SINAD 4 dB with noise alone is reached at an
 * in-filter CNR of about 5.5 dB in 15 kHz, below the FM threshold, so weak signals end at exactly 0.
 */

import { dbToLinearPower, linearAmplitudeToDb, linearPowerToDb } from '@app/utils/rftk-db';
import { powerRatioToDbSafe } from '../radio/db-convert';
export const FM_INTELLIGIBILITY_DEFAULTS = { peakDeviationHz: 5000, audioBandwidthHz: 3000 } as const;

const FIT = {
  A: 0.68809,
  B: 27.269,
  C: 15.05,
  XC: 0.64847,
  S: 0.0015005,
  BETA: 0.0020423,
  K: 38.886,
  CT: 8.3902,
  TQ: 1.8367,
  /** Exponent combining the two filter sides */
  P: 2.4325,
} as const;

const SINAD_FLOOR_DB = -5;

/** SINAD at or below which the voice is unintelligible (intelligibility exactly 0), dB */
export const FM_SINAD_ZERO_DB = 4;
/** SINAD at or above which the voice is fully intelligible (intelligibility exactly 1), dB */
export const FM_SINAD_FULL_DB = 20;
const SINAD_MID_DB = 10;
const SINAD_SCALE_DB = 2;

export interface FmIntelligibilityInput {
  /** Receive (IF) filter full width, Hz (e.g. 15000). */
  filterWidthHz: number;
  /** Receiver tuning minus carrier frequency, Hz (sign ignored). */
  tuningOffsetHz: number;
  /** Transmitter peak deviation, Hz. Default 5000. */
  peakDeviationHz?: number;
  /** Highest modulating audio frequency, Hz. Default 3000. */
  audioBandwidthHz?: number;
  /** Carrier-to-noise density, dB-Hz. Omit or Infinity = noiseless. */
  cn0DbHz?: number;
}

export interface FmIntelligibilityEstimate {
  /** 0..1, a monotone function of sinadDb (see intelligibilityFromSinad). */
  intelligibility: number;
  /** Predicted SINAD of the recovered audio, dB (floored at -5). */
  sinadDb: number;
  /** SINAD from the receive filter alone (noiseless), dB (floored at -5). */
  distortionSinadDb: number;
  /** Carrier-to-noise ratio inside the receive filter, dB (Infinity when noiseless). */
  cnrInFilterDb: number;
}

/** Convenience: C/N0 (dB-Hz) from an SNR measured in a given bandwidth. */
export function cn0FromSnr(snrDb: number, bandwidthHz: number): number {
  return snrDb + powerRatioToDbSafe(Math.max(1, bandwidthHz));
}

const logistic = (s: number): number => 1 / (1 + Math.exp(-(s - SINAD_MID_DB) / SINAD_SCALE_DB));
const L_ZERO = logistic(FM_SINAD_ZERO_DB);
const L_FULL = logistic(FM_SINAD_FULL_DB);

/** Maps a SINAD in dB to the 0..1 intelligibility scale: exactly 0 at or below 4 dB, exactly 1 at or above 20 dB, monotone between. */
export function intelligibilityFromSinad(sinadDb: number): number {
  if (!(sinadDb > FM_SINAD_ZERO_DB)) {
    return 0;
  }
  if (sinadDb >= FM_SINAD_FULL_DB) {
    return 1;
  }

  return Math.min(1, Math.max(0, (logistic(sinadDb) - L_ZERO) / (L_FULL - L_ZERO)));
}

/** Noiseless SINAD loss of the receive filter (deviation clipped by a narrow or mistuned filter), as a linear distortion power ratio */
function distortionPower(w: number, off: number, dev: number, fa: number): number {
  let d = 0;
  for (const r of [w / 2 - off, w / 2 + off]) {
    const x = (r - FIT.BETA * fa) / dev;
    const sd = Math.min(60, FIT.A + FIT.B * x + FIT.C / (1 + Math.exp(-(x - FIT.XC) / FIT.S)));
    d += dbToLinearPower(-sd / FIT.P);
  }

  return d ** FIT.P;
}

const toDb = (d: number): number => Math.max(SINAD_FLOOR_DB, -linearPowerToDb(d));

export function estimateFmIntelligibility(input: FmIntelligibilityInput): FmIntelligibilityEstimate {
  const w = Math.max(100, input.filterWidthHz);
  const off = Math.abs(input.tuningOffsetHz);
  const dev = Math.max(100, input.peakDeviationHz ?? FM_INTELLIGIBILITY_DEFAULTS.peakDeviationHz);
  const fa = Math.max(300, input.audioBandwidthHz ?? FM_INTELLIGIBILITY_DEFAULTS.audioBandwidthHz);
  const cn0 = input.cn0DbHz ?? Number.POSITIVE_INFINITY;

  const dist = distortionPower(w, off, dev, fa);
  let d = dist;
  const cnr = cn0 - linearPowerToDb(w);
  if (Number.isFinite(cn0)) {
    const sn = cn0 - FIT.K + linearAmplitudeToDb(dev / 5000) - linearPowerToDb(fa / 3000) - Math.exp(Math.min(30, (FIT.CT - cnr) / FIT.TQ));
    d += dbToLinearPower(-sn);
  } else if (cn0 === Number.NEGATIVE_INFINITY || Number.isNaN(cn0)) {
    // No carrier at all
    return { intelligibility: 0, sinadDb: SINAD_FLOOR_DB, distortionSinadDb: toDb(dist), cnrInFilterDb: Number.NEGATIVE_INFINITY };
  }
  const sinadDb = toDb(d);

  return { intelligibility: intelligibilityFromSinad(sinadDb), sinadDb, distortionSinadDb: toDb(dist), cnrInFilterDb: cnr };
}
