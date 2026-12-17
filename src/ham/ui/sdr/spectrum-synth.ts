/**
 * @file spectrum-synth - Display synthesiser between the simulated spectrum and the SDR canvas
 * @description The station produces one spectrum row per simulation second: the mean power per bin (signal plus
 * noise floor) with a small seeded jitter, which tests and objectives read as the measurement. A real SDR shows an
 * FFT power estimate many times a second, so this layer turns that mean into display frames:
 * - `simSignalFromRow` recovers the mean signal power per bin from the station row (the floor comes from the noise
 *   density, so the station's per-second jitter does not freeze into the display);
 * - `buildDisplayMean` resamples the mean onto finer display bins, replaces each voice FM signal with its
 *   instantaneous shape (wide and flickering during syllables, a narrow carrier in pauses; every frame carries the
 *   emission's full power) and applies the FFT window leakage so carriers have skirts;
 * - `SpectrumSynth.frame` draws one FFT power estimate: each bin is exponentially distributed about its mean
 *   (a single frame has about 5.6 dB standard deviation), then exponentially averaged over `DISPLAY_AVERAGING`
 *   equivalent frames for the trace. The waterfall takes the unaveraged frames, so it speckles like a real one.
 * Pure (no DOM): everything here runs in vitest.
 */

import { dbmToMw } from '../../radio/noise-sources';

/** Spectrum trace frames per second (display rate, independent of the 1 s simulation tick) */
export const SPECTRUM_FPS = 30;
/** Waterfall rows per second */
export const WATERFALL_ROWS_PER_S = 20;
/** Frame and row rate when the user prefers reduced motion */
export const REDUCED_MOTION_FPS = 4;
/** Exponential averaging of the trace, in equivalent FFT frames (per-bin spread narrows as 1/sqrt(N)) */
export const DISPLAY_AVERAGING = 5;
/** Display bins per simulated bin (finer grass than the 512-bin measurement; values stay per measurement RBW) */
export const DISPLAY_OVERSAMPLE = 2;
/** FFT window leakage in display bins (Blackman-Harris-like main lobe; sums to 1, so total power is unchanged) */
export const LEAKAGE_KERNEL: readonly number[] = (() => {
  const k = [-3, -2, -1, 0, 1, 2, 3].map((i) => Math.exp(-(i * i) / (2 * 0.95 * 0.95)));
  const s = k.reduce((a, b) => a + b, 0);

  return k.map((v) => v / s);
})();

/**
 * The station row's noise jitter: three uniforms, +-3 dB around the floor (spectrum-bins.ts). Its mean in linear
 * power is ((10^0.2 - 1) / (0.2 ln 10))^3 x 10^-0.3, and it never exceeds +3 dB.
 */
export const SIM_JITTER_MEAN = ((10 ** 0.2 - 1) / (0.2 * Math.LN10)) ** 3 * 10 ** -0.3;
export const SIM_JITTER_MAX = 10 ** 0.3;

export { dbmToMw };

/**
 * Mean signal power per bin (mW, floor removed) from a station spectrum row. Bins that sit inside the station's
 * noise jitter band are pure floor; above it the floor's mean share is removed. Returns the floor, mW per bin.
 */
export function simSignalFromRow(row: Float32Array, floorDbm: number, out: Float64Array): number {
  const floor = dbmToMw(floorDbm);
  const gate = floor * SIM_JITTER_MAX * 1.0001;
  for (let b = 0; b < row.length; b++) {
    const p = 10 ** (row[b] / 10);
    out[b] = p > gate ? p - floor * SIM_JITTER_MEAN : 0;
  }

  return floor;
}

/** Fast deterministic PRNG (xorshift32), (0, 1) */
export class Rng {
  private s_: number;

  constructor(seed = 0x9e3779b9) {
    this.s_ = seed >>> 0 || 1;
  }

  next(): number {
    let x = this.s_;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s_ = x >>> 0;

    return (this.s_ + 0.5) / 4294967296;
  }

  /** Standard normal (Box-Muller, one value) */
  normal(): number {
    return Math.sqrt(-2 * Math.log(this.next())) * Math.cos(2 * Math.PI * this.next());
  }
}

// ---- voice FM animation ----

/** Cue timing of a spoken transmission, seconds into its loop */
export interface VoiceCue {
  startS: number;
  endS: number;
}

/** Smooth deterministic value noise in [0, 1] */
function valueNoise(t: number, salt: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const h = (n: number): number => {
    const x = Math.sin((n + salt * 57.13) * 127.1) * 43758.5453;

    return x - Math.floor(x);
  };
  const u = f * f * (3 - 2 * f);

  return h(i) * (1 - u) + h(i + 1) * u;
}

/**
 * Speech activity in a generic voice transmission with no caption timing: phrases of 2 to 4 s with 0.3 to 0.8 s
 * breaths between them. Deterministic in t.
 */
export function genericSpeaking(tS: number, salt = 0): boolean {
  const slot = 3.4;
  const k = Math.floor(tS / slot);
  const gap = 0.3 + 0.5 * valueNoise(k + 0.5, salt + 3);

  return tS - k * slot < slot - gap;
}

/** Is a recording position inside a spoken cue */
export function cueSpeaking(posS: number, cues: readonly VoiceCue[]): boolean {
  for (const c of cues) {
    if (posS >= c.startS && posS < c.endS) {
      return true;
    }
  }

  return false;
}

/**
 * Modulation envelope 0..1 of FM voice at time t (seconds, continuous): syllables at about 4 to 5 per second with
 * varying stress while speaking, 0 in pauses (the carrier alone).
 */
export function speechEnvelope(tS: number, speaking: boolean, salt = 0): number {
  if (!speaking) {
    return 0;
  }
  const rate = 4.2 + 0.8 * Math.sin(2 * Math.PI * 0.21 * tS + salt);
  const phase = 2 * Math.PI * (rate * tS + 0.35 * valueNoise(tS * 0.9, salt + 1));
  const syllable = (0.5 + 0.5 * Math.sin(phase)) ** 0.7;
  const stress = 0.55 + 0.45 * valueNoise(tS * 2.3, salt + 2);

  return Math.min(1, 0.18 + 0.82 * syllable * stress);
}

/** A voice FM signal to animate in the display, in measurement-bin units of the current view */
export interface VoiceSignal {
  /** Carrier position, measurement bins from the left edge (fractional) */
  carrierBin: number;
  /** Modulation envelope 0..1 this frame */
  envelope: number;
}

/** Lumps of instantaneous FM energy per frame */
const VOICE_LUMPS = 5;
/** Spread of the energy during full modulation, relative to the signal's mean (time-averaged) RMS width */
const VOICE_SPREAD = 1.3;
const lumpWeights_ = new Float64Array(VOICE_LUMPS);

/** Region and RMS width (measurement bins) of the emission around `carrierBin` in a mean signal row */
export function voiceRegion(sig: Float64Array, carrierBin: number): { lo: number; hi: number; powerMw: number; rmsBins: number } | null {
  const n = sig.length;
  const c = Math.round(carrierBin);
  if (c < 0 || c >= n || sig[c] <= 0) {
    return null;
  }
  let lo = c;
  let hi = c;
  while (lo > 0 && sig[lo - 1] > 0) {
    lo--;
  }
  while (hi < n - 1 && sig[hi + 1] > 0) {
    hi++;
  }
  // A signal cut by the display edge is not animated (its power in view is not the whole emission)
  if (lo === 0 || hi === n - 1) {
    return null;
  }
  let p = 0;
  let m2 = 0;
  for (let b = lo; b <= hi; b++) {
    p += sig[b];
    m2 += sig[b] * (b - carrierBin) ** 2;
  }
  if (p <= 0) {
    return null;
  }

  return { lo, hi, powerMw: p, rmsBins: Math.sqrt(m2 / p) };
}

/**
 * Display-bin mean power (mW per measurement RBW) for one frame.
 * `sig` is the measurement-bin mean signal (floor removed), `floorMw` the floor per bin. Voice signals have their
 * mean shape replaced by this frame's instantaneous shape with the same total power. Window leakage applied last.
 */
export function buildDisplayMean(
  sig: Float64Array,
  floorMw: number,
  voices: readonly VoiceSignal[],
  rng: Rng,
  out: Float32Array,
  scratch: Float32Array,
  over = DISPLAY_OVERSAMPLE
): void {
  const n = sig.length;
  const d = out.length;
  // Linear interpolation between measurement-bin centres (values stay per measurement RBW)
  for (let i = 0; i < d; i++) {
    const p = (i + 0.5) / over - 0.5;
    const a = Math.max(0, Math.min(n - 1, Math.floor(p)));
    const b = Math.min(n - 1, a + 1);
    const t = Math.max(0, Math.min(1, p - a));
    scratch[i] = sig[a] * (1 - t) + sig[b] * t;
  }
  for (const v of voices) {
    const reg = voiceRegion(sig, v.carrierBin);
    if (!reg || reg.rmsBins < 1) {
      continue;
    }
    const i0 = reg.lo * over;
    const i1 = (reg.hi + 1) * over - 1;
    for (let i = i0; i <= i1; i++) {
      scratch[i] = 0;
    }
    const e = Math.max(0, Math.min(1, v.envelope));
    const rms = reg.rmsBins * over;
    // Carrier share: everything in a pause, little at full deviation
    const carrier = (1 - e) ** 1.5;
    const cx = (v.carrierBin + 0.5) * over - 0.5;
    const centreSd = VOICE_SPREAD * rms * e * 0.9;
    const lumpSd = Math.max(0.7, 0.45 * VOICE_SPREAD * rms * e);
    const limit = Math.min(cx - i0, i1 - cx);
    let total = 0;
    // Carrier line
    const ci = Math.round(cx);
    if (ci >= i0 && ci <= i1) {
      scratch[ci] += carrier;
      total += carrier;
    }
    if (carrier < 1) {
      let wsum = 0;
      const ws = lumpWeights_;
      for (let k = 0; k < VOICE_LUMPS; k++) {
        const w = -Math.log(rng.next());
        ws[k] = w;
        wsum += w;
      }
      for (let k = 0; k < VOICE_LUMPS; k++) {
        const w = ((1 - carrier) * ws[k]) / wsum;
        const mu = cx + Math.max(-limit, Math.min(limit, rng.normal() * centreSd));
        const a = Math.max(i0, Math.floor(mu - 3 * lumpSd));
        const b = Math.min(i1, Math.ceil(mu + 3 * lumpSd));
        let s = 0;
        for (let i = a; i <= b; i++) {
          s += Math.exp(-((i - mu) ** 2) / (2 * lumpSd * lumpSd));
        }
        if (s <= 0) {
          continue;
        }
        for (let i = a; i <= b; i++) {
          const add = (w * Math.exp(-((i - mu) ** 2) / (2 * lumpSd * lumpSd))) / s;
          scratch[i] += add;
          total += add;
        }
      }
    }
    // Same total power as the emission: display values are per measurement RBW, so display-bin power is value / over
    const k = total > 0 ? (reg.powerMw * over) / total : 0;
    for (let i = i0; i <= i1; i++) {
      scratch[i] *= k;
    }
  }
  // Add the floor, then leak through the window
  const half = (LEAKAGE_KERNEL.length - 1) / 2;
  for (let i = 0; i < d; i++) {
    let acc = 0;
    let wsum = 0;
    for (let j = -half; j <= half; j++) {
      const q = i + j;
      if (q < 0 || q >= d) {
        continue;
      }
      const w = LEAKAGE_KERNEL[j + half];
      acc += w * scratch[q];
      wsum += w;
    }
    out[i] = floorMw + acc / wsum;
  }
}

/** Shift an array right by `shift` bins (fractional: linear interpolation), filling exposed bins with `fill` */
export function shiftResample(arr: Float32Array, shift: number, fill: number, tmp: Float32Array): void {
  const n = arr.length;
  tmp.set(arr);
  for (let i = 0; i < n; i++) {
    const p = i - shift;
    const a = Math.floor(p);
    const t = p - a;
    if (a < 0 || a + 1 > n - 1) {
      arr[i] = a === n - 1 && t < 1e-9 ? tmp[a] : fill;
      continue;
    }
    arr[i] = tmp[a] * (1 - t) + tmp[a + 1] * t;
  }
}

/** Display bins the picture moves right when the view centre moves by `deltaHz` (content moves opposite to the centre) */
export function panShiftBins(deltaHz: number, spanHz: number, displayBins: number): number {
  return (-deltaHz / spanHz) * displayBins;
}

/**
 * One SDR display: per-frame FFT power estimates of a mean spectrum, an averaged trace, and waterfall rows.
 * No allocation per frame.
 */
export class SpectrumSynth {
  /** Averaged trace, mW per bin */
  readonly avgMw: Float32Array;
  /** Averaged trace, dBm per bin */
  readonly traceDb: Float32Array;
  /** Latest waterfall row, dBm per bin (valid after `takeRow`) */
  readonly rowDb: Float32Array;
  /** Latest single frame, mW per bin */
  readonly frameMw: Float32Array;
  readonly rng: Rng;
  private readonly rowAcc_: Float32Array;
  private readonly tmp_: Float32Array;
  private rowN_ = 0;
  private primed_ = false;

  constructor(
    readonly bins: number,
    seed = 0x2545f491
  ) {
    this.avgMw = new Float32Array(bins);
    this.traceDb = new Float32Array(bins);
    this.rowDb = new Float32Array(bins).fill(-300);
    this.frameMw = new Float32Array(bins);
    this.rowAcc_ = new Float32Array(bins);
    this.tmp_ = new Float32Array(bins);
    this.rng = new Rng(seed);
  }

  /** One FFT frame of `meanMw` (exponential per bin), folded into the averaged trace and the pending waterfall row */
  frame(meanMw: Float32Array, averaging = DISPLAY_AVERAGING): void {
    const alpha = 2 / (Math.max(1, averaging) + 1);
    const rng = this.rng;
    const avg = this.avgMw;
    for (let b = 0; b < this.bins; b++) {
      const m = meanMw[b];
      const x = -m * Math.log(rng.next());
      this.frameMw[b] = x;
      // A fresh display starts at the mean so the trace does not climb out of zero
      avg[b] = this.primed_ ? avg[b] + alpha * (x - avg[b]) : m;
      this.traceDb[b] = 10 * Math.log10(avg[b] > 1e-30 ? avg[b] : 1e-30);
      this.rowAcc_[b] += x;
    }
    this.primed_ = true;
    this.rowN_++;
  }

  /**
   * One measured spectrum from a real receiver, mW per bin: folded into the trace and the pending waterfall row as it
   * is. A measured spectrum carries its own noise, so no frame-to-frame variation is drawn on top.
   */
  measured(powerMw: Float32Array, averaging = 2): void {
    const alpha = 2 / (Math.max(1, averaging) + 1);
    const avg = this.avgMw;
    for (let b = 0; b < this.bins; b++) {
      const x = powerMw[b];
      this.frameMw[b] = x;
      avg[b] = this.primed_ ? avg[b] + alpha * (x - avg[b]) : x;
      this.traceDb[b] = 10 * Math.log10(avg[b] > 1e-30 ? avg[b] : 1e-30);
      this.rowAcc_[b] += x;
    }
    this.primed_ = true;
    this.rowN_++;
  }

  /** Has the display drawn a frame since it started or was reset */
  get primed(): boolean {
    return this.primed_;
  }

  /** Is there a frame since the last waterfall row */
  get rowPending(): boolean {
    return this.rowN_ > 0;
  }

  /**
   * Close the pending waterfall row (mean of the frames since the last row) into `rowDb`.
   * With no frame since the last row (a stalled tab owing several rows) the previous row repeats.
   */
  takeRow(): Float32Array {
    if (this.rowN_ === 0) {
      return this.rowDb;
    }
    const n = this.rowN_;
    for (let b = 0; b < this.bins; b++) {
      const v = this.rowAcc_[b] / n;
      this.rowDb[b] = 10 * Math.log10(v > 1e-30 ? v : 1e-30);
      this.rowAcc_[b] = 0;
    }
    this.rowN_ = 0;

    return this.rowDb;
  }

  /** The view moved: shift the averaging state with the picture; bins scrolling in start at the floor */
  shift(bins: number, floorMw: number): void {
    shiftResample(this.avgMw, bins, floorMw, this.tmp_);
    shiftResample(this.rowAcc_, bins, floorMw * this.rowN_, this.tmp_);
    for (let b = 0; b < this.bins; b++) {
      this.traceDb[b] = 10 * Math.log10(this.avgMw[b] > 1e-30 ? this.avgMw[b] : 1e-30);
    }
  }

  /** Forget the averaging state (span change) */
  reset(): void {
    this.avgMw.fill(0);
    this.rowAcc_.fill(0);
    this.rowN_ = 0;
    this.rowDb.fill(-300);
    this.primed_ = false;
  }
}
