/**
 * @file fm-voice - FM voice emission shape and receive-filter effects
 * @description The reference FM voice transmission (5 kHz peak deviation, 300-3000 Hz audio,
 * Carson occupied bandwidth 2 (deviation + audio) = 16 kHz), its power spectral density, and the
 * intelligibility of a receiver whose IF filter clips the deviation or is
 * mistuned. Carson width is the transmitter's occupied bandwidth, not the narrowest usable filter.
 *
 * `fmVoiceIntelligibility` wraps the one fitted model (`estimateFmIntelligibility` in
 * `src/ham/audio/fm-intelligibility`) that the receiver audio uses too.
 */

import { estimateFmIntelligibility, type FmIntelligibilityEstimate, type FmIntelligibilityInput } from '../audio/fm-intelligibility';

/** Reference amateur FM voice transmission */
export const FM_VOICE_REFERENCE: Readonly<{ peakDeviationHz: number; audioLowHz: number; audioHighHz: number }> = { peakDeviationHz: 5000, audioLowHz: 300, audioHighHz: 3000 };

/**
 * Carson's rule occupied bandwidth (about 98 percent of the power), Hz.
 * TODO(rftk): general modulation helper, belongs in rftk.
 */
export function carsonBandwidthHz(peakDeviationHz: number, audioHighHz: number): number {
  return 2 * (peakDeviationHz + audioHighHz);
}

/** Two-sided z for 98 percent of a Gaussian */
const Z98 = 2.326;

/** Standard deviation of the Gaussian-like FM voice power spectrum whose 98 percent width is the Carson width, Hz */
export function fmPsdSigmaHz(occupiedBandwidthHz: number): number {
  return Math.max(occupiedBandwidthHz, 1) / (2 * Z98);
}

/**
 * Error function, Abramowitz and Stegun 7.1.26 (absolute error below 1.5e-7).
 * TODO(rftk): numeric helper, belongs in rftk core.
 */
export function erf(x: number): number {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);

  return s * y;
}

/** Standard normal CDF */
export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export type { FmIntelligibilityEstimate, FmIntelligibilityInput } from '../audio/fm-intelligibility';

export interface FmVoiceEstimate extends FmIntelligibilityEstimate {
  /** The receive filter alone (centred) distorts the voice audibly */
  filterTooNarrow: boolean;
  /** The tuning offset distorts the voice audibly beyond what the filter width does */
  mistuned: boolean;
}

/** Fraction of an FM voice emission's power inside a filter of the given width and offset (Gaussian-like spectrum) */
export function fmPowerInFilterFraction(filterWidthHz: number, tuningOffsetHz: number, occupiedBandwidthHz: number): number {
  const s = fmPsdSigmaHz(occupiedBandwidthHz);
  const half = Math.max(filterWidthHz, 0) / 2;
  const off = Math.abs(tuningOffsetHz);

  return Math.max(0, normalCdf((half - off) / s) - normalCdf((-half - off) / s));
}

/**
 * Noiseless SINAD below which the receive filter alone audibly distorts the voice, dB. The DSP reference
 * is about 28 dB with any filter wide enough (25, 15, 12.5 kHz; 9 kHz measures 27.3 dB); 24 dB is 4 dB
 * below that ceiling, so 6 kHz (8.6 dB), 2.4 kHz and 500 Hz count as too narrow and 9 kHz and wider do not.
 */
export const FM_FILTER_DISTORTION_SINAD_DB = 24;

/**
 * The FM voice intelligibility model used by the simulation and the receiver audio alike: the fitted
 * `estimateFmIntelligibility` (SINAD measured from the DSP core, intelligibility a monotone function of it).
 * Adds the receive-filter flags the reception model reports.
 */
export function fmVoiceIntelligibility(input: FmIntelligibilityInput): FmVoiceEstimate {
  const est = estimateFmIntelligibility(input);
  const centred = input.tuningOffsetHz === 0 ? est : estimateFmIntelligibility({ ...input, tuningOffsetHz: 0, cn0DbHz: undefined });
  const filterTooNarrow = centred.distortionSinadDb < FM_FILTER_DISTORTION_SINAD_DB;
  // Mistuning: the offset alone pushes the filter distortion over the line (or 3 dB further when it already is)
  const mistuned = est.distortionSinadDb < FM_FILTER_DISTORTION_SINAD_DB && est.distortionSinadDb < centred.distortionSinadDb - (filterTooNarrow ? 3 : 1);

  return { ...est, filterTooNarrow, mistuned };
}
