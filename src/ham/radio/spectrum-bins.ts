/**
 * @file spectrum-bins - One waterfall/spectrum row for an SDR display
 * @description A spectrum measurement has its own settings, independent of the demodulator:
 * display centre, display span, bin count and resolution bandwidth (RBW, default span/bins).
 * Each bin reports the power inside one RBW window: the noise density (thermal plus external,
 * counted once) times the RBW, plus the integral of each emission's power spectral density over
 * that window. The receive filter width does not enter the measurement. FM voice uses a
 * Gaussian-like spectrum whose 98 percent width is its occupied (Carson) bandwidth; SSB and the
 * other voice/data modes use a flat top with soft skirts; CW and FT8 are flat. Every shape
 * integrates to the emission's total power. Noise is a deterministic seeded pseudo-noise.
 */

import { gaussianRbwNoiseBandwidthHz, standardNormalCdf } from '@rftk';
import type { HamMode } from '../ham-types';
import { powerRatioToDbSafe } from './db-convert';
import { fmPsdSigmaHz } from './fm-voice';
import { dbmToMw } from './noise-sources';

export interface SpectrumEmission {
  freqHz: number;
  /** Transmitter occupied bandwidth, Hz */
  bandwidthHz: number;
  mode: HamMode;
  /** Total received power of the emission, dBm */
  rssiDbm: number;
}

/** Default bin count of an SDR spectrum row */
export const SPECTRUM_DEFAULT_BINS = 512;

export interface SpectrumRowInput {
  /** Display centre, Hz (may differ from the tuned frequency) */
  centerHz: number;
  /** Display span, Hz */
  spanHz: number;
  /** Number of bins. Default 512 */
  bins?: number;
  /** Resolution bandwidth, Hz. Default span / bins */
  rbwHz?: number;
  emissions: readonly SpectrumEmission[];
  /**
   * Total noise density at the receiver input (thermal kT F plus every external source), dBm/Hz.
   * Preferred: the floor in each bin is this plus 10 log10(RBW).
   */
  noiseDensityDbmHz?: number;
  /** Legacy: average noise power in one bin, dBm (before `noiseSourceRiseDb`). Ignored when `noiseDensityDbmHz` is given */
  noiseFloorDbm?: number;
  /** Legacy: broadband rise added once to `noiseFloorDbm`, dB. Ignored when `noiseDensityDbmHz` is given */
  noiseSourceRiseDb?: number;
  seed: number;
}

/** Small deterministic PRNG, [0,1) */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Frequency span [lo, hi] an emission occupies, Hz */
export function occupiedRangeHz(e: Pick<SpectrumEmission, 'freqHz' | 'bandwidthHz' | 'mode'>): [number, number] {
  if (e.mode === 'USB' || e.mode === 'FT8') {
    return [e.freqHz, e.freqHz + e.bandwidthHz];
  }
  if (e.mode === 'LSB') {
    return [e.freqHz - e.bandwidthHz, e.freqHz];
  }

  return [e.freqHz - e.bandwidthHz / 2, e.freqHz + e.bandwidthHz / 2];
}

const isFmShaped = (mode: HamMode): boolean => mode === 'FM' || mode === 'PKT';

/** Cumulative fraction of a trapezoid (flat top, linear skirts of width `skirt` inside [lo, hi]) below x */
function trapezoidCdf(x: number, lo: number, hi: number, skirt: number): number {
  if (x <= lo) {
    return 0;
  }
  if (x >= hi) {
    return 1;
  }
  const s = Math.min(skirt, (hi - lo) / 2);
  if (s <= 0) {
    return (x - lo) / (hi - lo);
  }
  const total = hi - lo - s;
  let area: number;
  if (x < lo + s) {
    area = (x - lo) ** 2 / (2 * s);
  } else if (x <= hi - s) {
    area = s / 2 + (x - lo - s);
  } else {
    area = total - (hi - x) ** 2 / (2 * s);
  }

  return area / total;
}

/**
 * Fraction (0..1) of an emission's power between loHz and hiHz, from its power spectral density shape.
 * FM/PKT: Gaussian whose 98 percent width is the occupied bandwidth; CW/FT8: flat; others: flat top with
 * 15 percent linear skirts.
 */
export function emissionPowerFraction(e: Pick<SpectrumEmission, 'freqHz' | 'bandwidthHz' | 'mode'>, loHz: number, hiHz: number): number {
  if (hiHz <= loHz) {
    return 0;
  }
  if (isFmShaped(e.mode)) {
    const s = fmPsdSigmaHz(e.bandwidthHz);

    const hi = (hiHz - e.freqHz) / s;
    const lo = (loHz - e.freqHz) / s;
    if (Number.isNaN(hi) || Number.isNaN(lo)) return Number.NaN; // rftk throws on NaN bounds

    return Math.max(0, standardNormalCdf(hi) - standardNormalCdf(lo));
  }
  const [eLo, eHi] = occupiedRangeHz(e);
  const w = Math.max(eHi - eLo, 1);
  const skirt = e.mode === 'CW' || e.mode === 'FT8' ? 0 : 0.15 * w;
  const hi = eLo + w;

  return Math.max(0, trapezoidCdf(hiHz, eLo, hi, skirt) - trapezoidCdf(loHz, eLo, hi, skirt));
}

/** Resolution bandwidth of a row, Hz */
export function spectrumRbwHz(input: Pick<SpectrumRowInput, 'spanHz' | 'bins' | 'rbwHz'>): number {
  return input.rbwHz ?? input.spanHz / (input.bins ?? SPECTRUM_DEFAULT_BINS);
}

/** Mean noise power in one bin (before the pseudo-noise jitter), dBm: density plus 10 log10 of the Gaussian RBW noise bandwidth */
export function spectrumFloorDbm(input: Pick<SpectrumRowInput, 'spanHz' | 'bins' | 'rbwHz' | 'noiseDensityDbmHz' | 'noiseFloorDbm' | 'noiseSourceRiseDb'>): number {
  if (input.noiseDensityDbmHz !== undefined) {
    const rbwHz = spectrumRbwHz(input);
    // The Gaussian RBW filter passes noise in its ENBW, a little more than the RBW; rftk throws on rbw <= 0
    const noiseBandwidthHz = rbwHz > 0 && Number.isFinite(rbwHz) ? gaussianRbwNoiseBandwidthHz(rbwHz) : rbwHz;

    return input.noiseDensityDbmHz + powerRatioToDbSafe(noiseBandwidthHz);
  }

  return (input.noiseFloorDbm ?? -174) + (input.noiseSourceRiseDb ?? 0);
}

export function generateSpectrumRow(input: SpectrumRowInput): Float32Array {
  const { spanHz, centerHz } = input;
  const bins = input.bins ?? SPECTRUM_DEFAULT_BINS;
  const row = new Float32Array(bins);
  const binHz = spanHz / bins;
  const rbw = spectrumRbwHz(input);
  const lo = centerHz - spanHz / 2;
  const rand = mulberry32(input.seed);
  const floorMw = dbmToMw(spectrumFloorDbm(input));

  // Linear signal power inside each bin's RBW window
  const sig = new Float64Array(bins);
  for (const e of input.emissions) {
    const totalMw = dbmToMw(e.rssiDbm);
    // Skip bins the emission cannot reach (FM tails beyond 3 occupied widths are negligible)
    const reach = isFmShaped(e.mode) ? 1.5 * e.bandwidthHz : e.bandwidthHz;
    const first = Math.max(0, Math.floor((e.freqHz - reach - rbw - lo) / binHz));
    const last = Math.min(bins - 1, Math.ceil((e.freqHz + reach + rbw - lo) / binHz));
    for (let b = first; b <= last; b++) {
      const mid = lo + (b + 0.5) * binHz;
      sig[b] += totalMw * emissionPowerFraction(e, mid - rbw / 2, mid + rbw / 2);
    }
  }

  for (let b = 0; b < bins; b++) {
    // Pseudo-noise: roughly Gaussian +-1.5 dB around the floor (sum of three uniforms)
    const jitterDb = (rand() + rand() + rand() - 1.5) * 2;
    row[b] = 10 * Math.log10(floorMw * 10 ** (jitterDb / 10) + sig[b]);
  }

  return row;
}
