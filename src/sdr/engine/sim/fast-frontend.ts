/**
 * rftk's receiver front end (ReceiverFrontend) with the same stages and the same numbers, computed fast enough for the
 * wideband receiver's 4 MS/s in a browser worker: the noise is read from a stored table of Gaussians instead of being
 * made sample by sample (a different draw of the same noise), the limiter squares instead of taking a square root for
 * every sample, the spurs turn by recurrence, and the symmetric passband filter is folded in half.
 * fast-frontend.test.ts holds its spectrum and levels to rftk's own.
 *
 * It reads the settings rftk derives (scale, noise, spurs, clip level, taps) from the parent's fields, so there is one
 * source for them. Tuner mode only; anything else goes to the parent.
 */
import {
  CLOCK_CHUNK,
  type ClockRotator,
  envelopeLimit,
  type FrontendConfig,
  fmix32,
  gaussianPair,
  type IqInput,
  noiseKey,
  ReceiverFrontend,
  type StreamingFir,
} from '@rftk/rx-frontend';

/** Complex samples in the noise table (a power of two) and the stretch read from one seeded place in it. */
const NOISE_SAMPLES = 1 << 20;
const NOISE_SEGMENT = 4096;
const LSB_PER_FULL_SCALE = 127.5;
/** Passband taps under this (the middle one is near 1) are not summed. */
const NEGLIGIBLE_TAP = 3e-4;

let noiseTable: Float32Array | null = null;

function gaussians(): Float32Array {
  if (noiseTable) {
    return noiseTable;
  }
  const table = new Float32Array(2 * NOISE_SAMPLES);
  const key = noiseKey(0x46415354, 0);
  const g = new Float64Array(2);
  for (let i = 0; i < NOISE_SAMPLES; i++) {
    gaussianPair(key, i, g);
    table[2 * i] = g[0] as number;
    table[2 * i + 1] = g[1] as number;
  }
  noiseTable = table;

  return table;
}

interface Internals {
  n_: number;
  buf_: Float64Array;
  readonly scale_: number;
  readonly feSigma_: number;
  readonly adcSigma_: number;
  readonly spurs_: ReadonlyArray<{ amp: number; cyclesPerSample: number; phase0: number }>;
  readonly clipLevel_: number;
  readonly fir_: StreamingFir | null;
  readonly rotator_: ClockRotator;
}

/** ClockRotator's fields: its step for the chunk and the phasor at the next sample. */
interface Rotator {
  chunk_: number;
  next_: number;
  re_: number;
  im_: number;
  readonly stepRe_: number;
  readonly stepIm_: number;
  startChunk_(chunk: number, idx: number): void;
}

/** ClockRotator.apply, a chunk at a time with two phasors so that neither waits for the other. */
function rotate(rot: Rotator, b: Float64Array, n0: number, n: number): void {
  if (rot.chunk_ >= 0 && n0 !== rot.next_) {
    throw new Error('ClockRotator: samples must be contiguous');
  }
  let j = 0;
  while (j < n) {
    const idx = n0 + j;
    const into = idx % CLOCK_CHUNK;
    if (into === 0 || rot.chunk_ < 0) {
      rot.startChunk_(Math.floor(idx / CLOCK_CHUNK), idx);
    }
    const count = Math.min(n - j, CLOCK_CHUNK - into);
    const cr = rot.stepRe_;
    const ci = rot.stepIm_;
    const c2r = cr * cr - ci * ci;
    const c2i = 2 * cr * ci;
    let ar = rot.re_;
    let ai = rot.im_;
    let br = ar * cr - ai * ci;
    let bi = ar * ci + ai * cr;
    let o = 2 * j;
    for (const end = o + 4 * (count >> 1); o < end; o += 4) {
      const x0 = b[o] as number;
      const y0 = b[o + 1] as number;
      const x1 = b[o + 2] as number;
      const y1 = b[o + 3] as number;
      b[o] = x0 * ar - y0 * ai;
      b[o + 1] = x0 * ai + y0 * ar;
      b[o + 2] = x1 * br - y1 * bi;
      b[o + 3] = x1 * bi + y1 * br;
      let t = ar * c2r - ai * c2i;
      ai = ar * c2i + ai * c2r;
      ar = t;
      t = br * c2r - bi * c2i;
      bi = br * c2i + bi * c2r;
      br = t;
    }
    if (count & 1) {
      const x0 = b[o] as number;
      const y0 = b[o + 1] as number;
      b[o] = x0 * ar - y0 * ai;
      b[o + 1] = x0 * ai + y0 * ar;
      ar = br;
      ai = bi;
    }
    rot.re_ = ar;
    rot.im_ = ai;
    j += count;
  }
  rot.next_ = n0 + n;
}

export class FastRxFrontend extends ReceiverFrontend {
  private readonly segmentKey_: number;
  private work_: Float64Array = new Float64Array(0);

  constructor(config: FrontendConfig) {
    super(config);
    this.segmentKey_ = fmix32(config.seed ^ 0x6e6f6973);
    // Made now, before the stream's clock starts: it takes 0.3 to 0.5 s on a slow computer
    gaussians();
  }

  override process(input: IqInput, folded?: IqInput): Uint8Array {
    const self = this as unknown as Internals;
    const fir = self.fir_;
    const taps = fir?.taps;
    if (this.mode !== 'tuner' || folded !== undefined || (taps && !isSymmetric(taps))) {
      return super.process(input, folded);
    }
    const n = input.length >> 1;
    const n0 = self.n_;
    // The filter's history lives in front of the block in one buffer
    const hl = taps ? 2 * (taps.length - 1) : 0;
    if (this.work_.length !== hl + 2 * n) {
      const next = new Float64Array(hl + 2 * n);
      next.set(this.work_.subarray(Math.max(0, this.work_.length - hl)));
      this.work_ = next;
      self.buf_ = new Float64Array(2 * n);
    } else {
      this.work_.copyWithin(0, 2 * n);
    }
    const work = this.work_;
    const b = self.buf_;
    b.set(input.length === b.length ? input : input.subarray(0, 2 * n));
    if (this.stages.frequencyError) {
      rotate(self.rotator_ as unknown as Rotator, b, n0, n);
    }
    this.gainAndNoise_(self, b, n0, n);
    // Spurs, then the limiter
    for (const sp of self.spurs_) {
      addSpur(b, n, n0, sp.amp, sp.cyclesPerSample, sp.phase0);
    }
    let limited = 0;
    if (this.stages.limiter) {
      const c = self.clipLevel_;
      const c2 = c * c;
      for (let j = 0; j < 2 * n; j += 2) {
        const re = b[j] as number;
        const im = b[j + 1] as number;
        const r2 = re * re + im * im;
        if (r2 > c2) {
          const r = Math.sqrt(r2);
          const k = envelopeLimit(r, c) / r;
          b[j] = re * k;
          b[j + 1] = im * k;
          limited++;
        }
      }
    }
    if (taps) {
      work.set(b, hl);
      filterSymmetric(work, b, taps, n);
    }
    this.stats.samples = n;
    this.stats.limitedSamples = limited;
    self.n_ = n0 + n;

    return this.quantise_(b, n);
  }

  private gainAndNoise_(self: Internals, b: Float64Array, n0: number, n: number): void {
    const s = self.scale_;
    const sigma = Math.hypot(self.feSigma_, self.adcSigma_);
    if (!(sigma > 0)) {
      for (let i = 0; i < 2 * n; i++) {
        b[i] = (b[i] as number) * s;
      }

      return;
    }
    const table = gaussians();
    let j = 0;
    while (j < n) {
      const g = n0 + j;
      const seg = Math.floor(g / NOISE_SEGMENT);
      const inSeg = g - seg * NOISE_SEGMENT;
      const count = Math.min(n - j, NOISE_SEGMENT - inSeg);
      let t = 2 * (((fmix32(this.segmentKey_ ^ seg) >>> 0) % (NOISE_SAMPLES - NOISE_SEGMENT)) + inSeg);
      for (let i = 2 * j, end = 2 * (j + count); i < end; i++, t++) {
        b[i] = (b[i] as number) * s + sigma * (table[t] as number);
      }
      j += count;
    }
  }

  /** Image, DC offset and the 8-bit converter in one pass. */
  private quantise_(b: Float64Array, n: number): Uint8Array {
    const profile = this.profile;
    const image = this.stages.image && Number.isFinite(profile.imageRejectionDb) ? 10 ** (-profile.imageRejectionDb / 20) : 0;
    const br = image * Math.cos(profile.imagePhaseRad);
    const bi = image * Math.sin(profile.imagePhaseRad);
    const dcI = (this.stages.dcOffset ? profile.dcOffsetLsb.i : 0) + 128;
    const dcQ = (this.stages.dcOffset ? profile.dcOffsetLsb.q : 0) + 128;
    const out = new Uint8Array(2 * n);
    let rails = 0;
    for (let j = 0; j < 2 * n; j += 2) {
      const re = b[j] as number;
      const im = b[j + 1] as number;
      // y + beta * conj(y)
      let i = Math.floor((re + br * re + bi * im) * LSB_PER_FULL_SCALE + dcI);
      let q = Math.floor((im + bi * re - br * im) * LSB_PER_FULL_SCALE + dcQ);
      if (i <= 0) {
        i = 0;
        rails++;
      } else if (i >= 255) {
        i = 255;
        rails++;
      }
      if (q <= 0) {
        q = 0;
        rails++;
      } else if (q >= 255) {
        q = 255;
        rails++;
      }
      out[j] = i;
      out[j + 1] = q;
    }
    this.stats.railBytes = rails;

    return out;
  }
}

function isSymmetric(taps: Float64Array): boolean {
  for (let k = 0; k < taps.length >> 1; k++) {
    if (Math.abs((taps[k] as number) - (taps[taps.length - 1 - k] as number)) > 1e-12) {
      return false;
    }
  }

  return taps.length % 2 === 1;
}

function addSpur(b: Float64Array, n: number, n0: number, amp: number, cyclesPerSample: number, phase0: number): void {
  // Exact phase at the block's start (split so that a long stream keeps its precision), then a recurrence
  const high = Math.floor(n0 / 65_536);
  const low = n0 - high * 65_536;
  const cyc = phase0 + ((((cyclesPerSample * 65_536) % 1) * high) % 1) + ((cyclesPerSample * low) % 1);
  let wr = amp * Math.cos(2 * Math.PI * cyc);
  let wi = amp * Math.sin(2 * Math.PI * cyc);
  const cr = Math.cos(2 * Math.PI * cyclesPerSample);
  const ci = Math.sin(2 * Math.PI * cyclesPerSample);
  for (let j = 0; j < 2 * n; j += 2) {
    b[j] = (b[j] as number) + wr;
    b[j + 1] = (b[j + 1] as number) + wi;
    const nr = wr * cr - wi * ci;
    wi = wr * ci + wi * cr;
    wr = nr;
  }
}

/**
 * `work` holds `taps.length - 1` samples of history and then the block; writes the `n` filtered samples to `out`.
 * Two outputs share each pass over the taps.
 */
function filterSymmetric(work: Float64Array, out: Float64Array, taps: Float64Array, n: number): void {
  const L = taps.length;
  const half = L >> 1;
  const mid = taps[half] as number;
  // The outer taps of a windowed filter are nearly nothing: left out, the response moves by under 0.05 dB
  let first = 0;
  while (first < half && Math.abs(taps[first] as number) < NEGLIGIBLE_TAP) {
    first++;
  }
  let j = 0;
  for (; j + 4 <= 2 * n; j += 4) {
    let lo = j + 2 * first;
    let hi = j + 2 * (L - 1 - first);
    let re0 = mid * (work[j + 2 * half] as number);
    let im0 = mid * (work[j + 2 * half + 1] as number);
    let re1 = mid * (work[j + 2 * half + 2] as number);
    let im1 = mid * (work[j + 2 * half + 3] as number);
    for (let k = first; k < half; k++, lo += 2, hi -= 2) {
      const c = taps[k] as number;
      re0 += c * ((work[lo] as number) + (work[hi] as number));
      im0 += c * ((work[lo + 1] as number) + (work[hi + 1] as number));
      re1 += c * ((work[lo + 2] as number) + (work[hi + 2] as number));
      im1 += c * ((work[lo + 3] as number) + (work[hi + 3] as number));
    }
    out[j] = re0;
    out[j + 1] = im0;
    out[j + 2] = re1;
    out[j + 3] = im1;
  }
  for (; j < 2 * n; j += 2) {
    let re = 0;
    let im = 0;
    for (let k = 0; k < L; k++) {
      re += (taps[k] as number) * (work[j + 2 * k] as number);
      im += (taps[k] as number) * (work[j + 2 * k + 1] as number);
    }
    out[j] = re;
    out[j + 1] = im;
  }
}
