/**
 * A broadcast-style audio processor for the simulated FM stations, as small pure functions on Float32Array channels.
 *
 * Real stations do not send the programme as it comes: audio is pre-emphasised (75 us in the US), compressed so that the
 * level is steady, and limited so that the modulation sits near, and never over, the deviation limit. A station that
 * does this has a deviation that is almost always large, so its averaged spectrum is a broad, flat-topped block (Carson's
 * rule: about 2 x (75 + 53) = 256 kHz), where unprocessed speech makes a narrow peak that swells with the audio.
 *
 * Chain (all at the track rate, 192 kHz, on stereo-linked channels): pre-emphasis, wideband compressor (fast attack,
 * slow release), static make-up to a target rms, lookahead peak limiter. Receive only: numbers for the simulated receiver.
 * Every stage treats its input as one period of a loop (circular), so the loop join stays seamless.
 */

export const US_PREEMPHASIS_S = 75e-6;

/** Magnitude of the closed-form first-order pre-emphasis response 1 + j 2 pi f tau at f Hz. */
export function preemphasisMagnitude(fHz: number, tauS: number = US_PREEMPHASIS_S): number {
  return Math.hypot(1, 2 * Math.PI * fHz * tauS);
}

/** In-place pre-emphasis y[j] = x[j] + tau fs (x[j] - x[j-1]) (DC gain 1); the sample before the first is the last (a loop). */
export function preemphasise(x: Float32Array, rateHz: number, tauS: number = US_PREEMPHASIS_S): void {
  const a = tauS * rateHz;
  let prev = x.length > 0 ? (x[x.length - 1] as number) : 0;
  for (let j = 0; j < x.length; j++) {
    const v = x[j] as number;
    x[j] = v + a * (v - prev);
    prev = v;
  }
}

export interface CompressorSettings {
  /** Level above which gain is reduced, dBFS. */
  thresholdDb: number;
  /** Input change per output change above the threshold (1 = off). */
  ratio: number;
  /** Width of the soft knee, dB. */
  kneeDb: number;
  attackS: number;
  releaseS: number;
}

/**
 * Static gain computer: the gain in dB (zero or negative) applied at an input level. Below the knee there is no gain
 * change; above it the level above the threshold is divided by `ratio`; inside the knee the two lines are joined by a
 * quadratic (the standard soft knee). Make-up gain comes later, as one static scale to a target rms.
 */
export function compressorGainDb(levelDb: number, s: Pick<CompressorSettings, 'thresholdDb' | 'ratio' | 'kneeDb'>): number {
  const over = levelDb - s.thresholdDb;
  const half = s.kneeDb / 2;
  const slope = 1 / s.ratio - 1;
  if (over <= -half) {
    return 0;
  }
  if (over >= half) {
    return slope * over;
  }

  return (slope * (over + half) ** 2) / (2 * s.kneeDb);
}

const dbOf = (lin: number): number => 20 * Math.log10(Math.max(lin, 1e-9));

/**
 * Wideband, stereo-linked compressor. The channels are modified in place. The detector follows the larger channel's peak
 * (instant attack, `releaseS` fall); the gain follows the gain computer with `attackS` and `releaseS`. A priming pass over the
 * end of the loop first, so that the state at the join is the state at the end.
 */
export function compress(channels: Float32Array[], rateHz: number, s: CompressorSettings): void {
  const n = (channels[0] as Float32Array).length;
  const aAttStep = Math.exp(-8 / (s.attackS * rateHz));
  const aRelStep = Math.exp(-8 / (s.releaseS * rateHz));
  // Detector fall time: a little faster than the gain release, so the gain release dominates
  const aDet = Math.exp(-1 / (0.05 * rateHz));
  // The gain computer and the gain are updated every STEP samples (42 us at 192 kHz, far inside the 2 ms attack)
  const STEP = 8;
  const prime = Math.min(n, Math.ceil(3 * (s.releaseS + 0.05) * rateHz));
  let env = 0;
  let gDb = 0;
  let g = 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = pass === 0 ? n - prime : 0; i < n; i++) {
      let peak = 0;
      for (const ch of channels) {
        peak = Math.max(peak, Math.abs(ch[i] as number));
      }
      env = peak > env ? peak : env * aDet + peak * (1 - aDet);
      if (i % STEP === 0) {
        const target = compressorGainDb(dbOf(env), s);
        // Less gain (more reduction) is the attack, more gain the release
        const a = target < gDb ? aAttStep : aRelStep;
        gDb = a * gDb + (1 - a) * target;
        g = 10 ** (gDb / 20);
      }
      if (pass === 1) {
        for (const ch of channels) {
          ch[i] = (ch[i] as number) * g;
        }
      }
    }
  }
}

/** Root mean square of the channels together. */
export function rms(channels: readonly Float32Array[]): number {
  let acc = 0;
  let count = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      acc += (ch[i] as number) ** 2;
    }
    count += ch.length;
  }

  return Math.sqrt(acc / Math.max(1, count));
}

/** Scales the channels (in place) to a given rms; silence stays silence. Returns the gain used. */
export function scaleToRms(channels: Float32Array[], target: number): number {
  const r = rms(channels);
  const g = r > 0 ? target / r : 1;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      ch[i] = (ch[i] as number) * g;
    }
  }

  return g;
}

/**
 * Soft clipper (in place): y = ceiling tanh(drive x / ceiling) / tanh(drive), so +-ceiling maps to +-ceiling
 * and quieter parts are raised; the heavier the drive, the more of the time the modulation sits near the limit.
 * Output magnitude never exceeds ceiling for inputs within +-ceiling.
 */
export function loudnessFlutter(channels: Float32Array[], rateHz: number, rmsDb: number, knotS: number, seed: number): void {
  const n = (channels[0] as Float32Array).length;
  const knots = Math.max(2, Math.round(n / rateHz / knotS));
  const g = new Float32Array(knots);
  let a = seed >>> 0 || 1;
  const rnd = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let k = 0; k < knots; k++) {
    g[k] = rmsDb * Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  }
  const step = n / knots;
  // The gain is evaluated every BLOCK samples and ramped linearly between (the knots are tens of ms apart, so the
  // ramp is exact to a small fraction of a dB); a cosine and a power per sample cost a tenth of a build.
  const BLOCK = 64;
  const gainAt = (i: number): number => {
    const x = i / step;
    const k = Math.floor(x);
    const w = 0.5 - 0.5 * Math.cos(Math.PI * (x - k));

    return 10 ** (((1 - w) * (g[k % knots] as number) + w * (g[(k + 1) % knots] as number)) / 20);
  };
  let lo = gainAt(0);
  for (let i0 = 0; i0 < n; i0 += BLOCK) {
    const hi = gainAt(Math.min(n, i0 + BLOCK));
    const end = Math.min(n, i0 + BLOCK);
    const slope = (hi - lo) / BLOCK;
    for (const ch of channels) {
      for (let i = i0; i < end; i++) {
        ch[i] = (ch[i] as number) * (lo + slope * (i - i0));
      }
    }
    lo = hi;
  }
}

export function softClip(channels: Float32Array[], ceiling: number, drive: number): void {
  if (drive <= 0) return;
  const k = ceiling / Math.tanh(drive);
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      ch[i] = k * Math.tanh(((ch[i] as number) * drive) / ceiling);
    }
  }
}

/**
 * Lookahead peak limiter on stereo-linked channels (in place, circular). The gain needed at each sample is
 * ceiling / peak; the gain used is the minimum of that over +-`windowSamples` smoothed by a moving average of the same
 * half-width, so it is never above the gain needed at any sample, falls smoothly before a peak (the attack) and
 * recovers after it. The output therefore never exceeds `ceiling`.
 */
export function limit(channels: Float32Array[], ceiling: number, windowSamples: number): void {
  const n = (channels[0] as Float32Array).length;
  // The largest float32 not above the ceiling (a float32 channel cannot hold 0.8 exactly)
  const cap = Math.fround(ceiling) > ceiling ? Math.fround(ceiling * (1 - 2 ** -22)) : Math.fround(ceiling);
  const w = Math.max(1, Math.floor(windowSamples));
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (const ch of channels) {
      peak = Math.max(peak, Math.abs(ch[i] as number));
    }
    need[i] = peak > ceiling ? ceiling / peak : 1;
  }
  // Sliding minimum over [i - w, i + w] (circular), by a monotonic deque over the extended index range
  const lo = new Float32Array(n);
  const total = n + 2 * w;
  const dq = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const at = (k: number): number => need[(((k - w) % n) + n) % n] as number;
  // Extended index k in [0, n + 2w) stands for sample k - w; the window of output i covers extended [i, i + 2w]
  for (let k = 0; k < total; k++) {
    const v = at(k);
    while (tail > head && at(dq[tail - 1] as number) >= v) tail--;
    dq[tail++] = k;
    const i = k - 2 * w;
    if (i >= 0) {
      while ((dq[head] as number) < i) head++;
      lo[i] = at(dq[head] as number);
    }
  }
  // Moving average of the minimum over the same half-width (circular)
  const len = 2 * w + 1;
  let sum = 0;
  for (let k = -w; k <= w; k++) {
    sum += lo[((k % n) + n) % n] as number;
  }
  for (let i = 0; i < n; i++) {
    const g = sum / len;
    for (const ch of channels) {
      const y = (ch[i] as number) * g;
      ch[i] = y > cap ? cap : y < -cap ? -cap : y;
    }
    sum += (lo[(i + w + 1) % n] as number) - (lo[(((i - w) % n) + n) % n] as number);
  }
}

export interface ProcessorPreset {
  compressor: CompressorSettings;
  /** Rms of the compressed audio relative to the limiter ceiling, before limiting. Higher is louder and flatter. */
  targetRms: number;
  /** Soft clipper drive before the limiter (0 = none): how hard the processor pushes the modulation to the limit. */
  clipDrive: number;
  /** Limiter lookahead, s. */
  lookaheadS: number;
  /**
   * Optional high-frequency limiter of the pre-emphasised audio (the "HF limiter" stage of a broadcast processor), as the
   * ceiling of the band above about 2.1 kHz (the 75 us corner) relative to the limiter ceiling. Without it, pre-emphasised
   * transients set the wideband limiter's gain and the body of the programme (below 2 kHz) never reaches the high
   * deviations that make the averaged spectrum a filled dome (Woodward: the spectrum follows the slow deviation's density).
   */
  hfCeiling?: number;
  /**
   * Residual loudness flutter of the programme, dB rms, as Gaussian knots `flutterKnotS` apart on the loop (smooth between
   * them, wrapped so the loop join stays seamless), applied before the clipper. Compressors never level syllables or beats
   * fully; real captures (blind trial 7) show the occupied width changing from row to row (relative step 0.08 to 0.21),
   * where the processed loops changed it slowly (0.04 to 0.12).
   */
  flutterDb?: number;
  flutterKnotS?: number;
  flutterSeed?: number;
  /** Drive of the HF limiter's soft clip (default 1.5). */
  hfDrive?: number;
}

/** Low-pass corner splitting the programme for the HF limiter, Hz (the 75 us pre-emphasis corner). */
const HF_SPLIT_HZ = 2122;

/**
 * Splits each channel at {@link HF_SPLIT_HZ} (two one-pole low-passes, run forward over the loop twice so the join is
 * seamless) and soft-clips the upper band to `ceiling`, then sums the bands again. In place.
 */
export function limitHighBand(channels: Float32Array[], rateHz: number, ceiling: number, drive = 1.5): void {
  const a = Math.exp((-2 * Math.PI * HF_SPLIT_HZ) / rateHz);
  const k = ceiling / Math.tanh(drive);
  for (const ch of channels) {
    const n = ch.length;
    const lo = new Float32Array(n);
    let y1 = 0;
    let y2 = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        y1 = a * y1 + (1 - a) * (ch[i] as number);
        y2 = a * y2 + (1 - a) * y1;
        if (pass === 1) {
          lo[i] = y2;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const l = lo[i] as number;
      const h = (ch[i] as number) - l;
      ch[i] = l + k * Math.tanh((h * drive) / ceiling);
    }
  }
}

/**
 * Processes one stereo programme (equal-length channels, a loop at `rateHz`) in place and returns it as mid and side
 * (M = (L+R)/2, S = (L-R)/2), the parts of the composite. Output peaks of L and R are at most `ceiling`, so the audio part of
 * the composite, M + S sin(2 pilot), is at most `ceiling` too.
 */
export function processBroadcast(left: Float32Array, right: Float32Array, rateHz: number, preset: ProcessorPreset, ceiling = 1): { mid: Float32Array; side: Float32Array } {
  preemphasise(left, rateHz);
  if (right !== left) {
    preemphasise(right, rateHz);
  }
  const channels = right === left ? [left] : [left, right];
  compress(channels, rateHz, preset.compressor);
  scaleToRms(channels, preset.targetRms * ceiling);
  if (preset.flutterDb !== undefined && preset.flutterDb > 0) {
    loudnessFlutter(channels, rateHz, preset.flutterDb, preset.flutterKnotS ?? 0.07, preset.flutterSeed ?? 1);
  }
  if (preset.hfCeiling !== undefined) {
    limitHighBand(channels, rateHz, preset.hfCeiling * ceiling, preset.hfDrive);
  }
  softClip(channels, ceiling, preset.clipDrive);
  limit(channels, ceiling, Math.round(preset.lookaheadS * rateHz));
  const n = left.length;
  const mid = new Float32Array(n);
  const side = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = left[i] as number;
    const r = right[i] as number;
    mid[i] = 0.5 * (l + r);
    side[i] = 0.5 * (l - r);
  }

  return { mid, side };
}
