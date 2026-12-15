/**
 * @file Small DSP building blocks for the FM receiver audio chain: windowed-sinc
 * FIR design, biquads, a one-time resampler and a seeded Gaussian source.
 * Pure TypeScript with no DOM or Web Audio imports, so it runs in vitest, in
 * node and inside an AudioWorkletGlobalScope.
 */

/** Zeroth-order modified Bessel function of the first kind (Kaiser window). */
function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const half = x / 2;
  for (let k = 1; k < 50; k++) {
    term *= (half / k) * (half / k);
    sum += term;
    if (term < sum * 1e-12) {
      break;
    }
  }

  return sum;
}

/**
 * Linear-phase low-pass FIR (Kaiser-windowed sinc) with unity DC gain.
 * `cutoffHz` is the -6 dB point. Used on I and Q, it is a complex band-pass
 * centred on the tuned frequency with full width 2 * cutoffHz.
 */
export function designLowpassFir(cutoffHz: number, sampleRate: number, taps: number, kaiserBeta = 5.65): Float32Array {
  const h = new Float32Array(taps);
  const fc = Math.min(0.499, Math.max(1e-4, cutoffHz / sampleRate));
  const mid = (taps - 1) / 2;
  const i0b = besselI0(kaiserBeta);
  let sum = 0;
  const raw = new Float64Array(taps);
  for (let n = 0; n < taps; n++) {
    const t = n - mid;
    const sinc = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
    const r = mid === 0 ? 0 : t / mid;
    const w = besselI0(kaiserBeta * Math.sqrt(Math.max(0, 1 - r * r))) / i0b;
    raw[n] = sinc * w;
    sum += raw[n];
  }
  for (let n = 0; n < taps; n++) {
    h[n] = raw[n] / sum;
  }

  return h;
}

/** Magnitude response (linear) of a real FIR at frequency f. */
export function firMagnitude(h: ArrayLike<number>, freqHz: number, sampleRate: number): number {
  let re = 0;
  let im = 0;
  const w = (2 * Math.PI * freqHz) / sampleRate;
  for (let n = 0; n < h.length; n++) {
    re += h[n] * Math.cos(w * n);
    im -= h[n] * Math.sin(w * n);
  }

  return Math.hypot(re, im);
}

/** Direct-form-I biquad section. Coefficients normalised so a0 = 1. */
export class Biquad {
  private x1_ = 0;
  private x2_ = 0;
  private y1_ = 0;
  private y2_ = 0;

  constructor(
    private readonly b0_: number,
    private readonly b1_: number,
    private readonly b2_: number,
    private readonly a1_: number,
    private readonly a2_: number
  ) {}

  /** RBJ cookbook low-pass. */
  static lowpass(freqHz: number, sampleRate: number, q = Math.SQRT1_2): Biquad {
    const w = (2 * Math.PI * freqHz) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cw = Math.cos(w);
    const a0 = 1 + alpha;

    return new Biquad((1 - cw) / 2 / a0, (1 - cw) / a0, (1 - cw) / 2 / a0, (-2 * cw) / a0, (1 - alpha) / a0);
  }

  /** RBJ cookbook high-pass. */
  static highpass(freqHz: number, sampleRate: number, q = Math.SQRT1_2): Biquad {
    const w = (2 * Math.PI * freqHz) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cw = Math.cos(w);
    const a0 = 1 + alpha;

    return new Biquad((1 + cw) / 2 / a0, -(1 + cw) / a0, (1 + cw) / 2 / a0, (-2 * cw) / a0, (1 - alpha) / a0);
  }

  /**
   * First-order shelf by bilinear transform of H(s) = (1 + s*tauZero) / (1 + s*tauPole).
   * Pre-emphasis: tauZero = 750 us, tauPole small. De-emphasis: the inverse.
   */
  static firstOrder(tauZeroS: number, tauPoleS: number, sampleRate: number): Biquad {
    const k = 2 * sampleRate;
    const a0 = 1 + k * tauPoleS;
    const b0 = (1 + k * tauZeroS) / a0;
    const b1 = (1 - k * tauZeroS) / a0;
    const a1 = (1 - k * tauPoleS) / a0;

    return new Biquad(b0, b1, 0, a1, 0);
  }

  process(x: number): number {
    const y = this.b0_ * x + this.b1_ * this.x1_ + this.b2_ * this.x2_ - this.a1_ * this.y1_ - this.a2_ * this.y2_;
    this.x2_ = this.x1_;
    this.x1_ = x;
    this.y2_ = this.y1_;
    this.y1_ = y;

    return y;
  }

  reset(): void {
    this.x1_ = 0;
    this.x2_ = 0;
    this.y1_ = 0;
    this.y2_ = 0;
  }
}

/** Butterworth Q values for a 4th-order filter built from two biquads. */
export const BUTTER4_Q = [0.5411961, 1.306563] as const;

/** Runs a cascade of biquads over a buffer in place (caller owns the buffer). */
export function runCascade(sections: readonly Biquad[], buf: Float32Array): void {
  for (const s of sections) {
    for (let i = 0; i < buf.length; i++) {
      buf[i] = s.process(buf[i]);
    }
  }
}

/**
 * Windowed-sinc resampler, run once when a recording is loaded. Returns a new
 * buffer; the input is never written.
 */
export function resample(input: ArrayLike<number>, fromRate: number, toRate: number, halfTaps = 24): Float32Array {
  if (fromRate === toRate) {
    return Float32Array.from(input);
  }
  const ratio = toRate / fromRate;
  const outLen = Math.floor(input.length * ratio);
  const out = new Float32Array(outLen);
  // Anti-alias cutoff at the lower Nyquist, slightly inside.
  const cutoff = Math.min(1, ratio) * 0.95;
  const beta = 7;
  const i0b = besselI0(beta);
  // Tabulated kernel (sinc x Kaiser) at 1/512-sample resolution, linearly interpolated.
  const res = 512;
  const table = new Float64Array(halfTaps * res + 2);
  for (let i = 0; i < table.length; i++) {
    const d = i / res;
    const x = Math.PI * d * cutoff;
    const sinc = d === 0 ? 1 : Math.sin(x) / x;
    const r = d / halfTaps;
    table[i] = r >= 1 ? 0 : (sinc * besselI0(beta * Math.sqrt(1 - r * r))) / i0b;
  }
  for (let j = 0; j < outLen; j++) {
    const t = j / ratio;
    const center = Math.floor(t);
    let acc = 0;
    let wsum = 0;
    for (let k = center - halfTaps + 1; k <= center + halfTaps; k++) {
      if (k < 0 || k >= input.length) {
        continue;
      }
      const pos = Math.abs(t - k) * res;
      const i0 = Math.floor(pos);
      const w = i0 + 1 < table.length ? table[i0] + (table[i0 + 1] - table[i0]) * (pos - i0) : 0;
      acc += input[k] * w;
      wsum += w;
    }
    out[j] = wsum === 0 ? 0 : acc / wsum;
  }

  return out;
}
