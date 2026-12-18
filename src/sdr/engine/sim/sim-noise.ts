/**
 * Seeded noise loops for the simulated radio's virtual transmitters. Everything here is a spectral look-alike made
 * from random numbers; none of it carries data and none of it is a standards-compliant signal.
 *
 * - `digitalSidebandLoop`: the "digital sideband look-alike". Broadcast stations that carry in-band digital sidebands
 *   show a flat-topped, noise-like block on each side of the analogue signal, between about 129 and 198 kHz from the
 *   carrier with steep edges, each side with its own level and a slight tilt. This builds that block as complex
 *   baseband noise, zero outside the two bands. It cannot be decoded. The loop is only a noise store: the scene
 *   reads it from a new seeded position every `SIDEBAND_SEGMENT_SAMPLES` samples, so what reaches the display never
 *   repeats (a plain loop repeats its whole spectrum every loop length, which shows as fixed vertical stripes).
 * - `hissLoop`: studio noise as it reaches the modulator: white noise, shaped by the 75 us pre-emphasis and
 *   band-limited to 15 kHz, at unit rms.
 *
 * Both are periodic by construction (built in the frequency domain), so looping them leaves no seam.
 */

/** Edges of the digital sideband look-alike, Hz from the carrier (each side). */
export const DIGITAL_SIDEBAND_LOW_HZ = 129_000;
export const DIGITAL_SIDEBAND_HIGH_HZ = 198_000;
/** Raised-cosine edge of each block, Hz: the blocks of in-band digital sidebands have steep, nearly square edges. */
const DIGITAL_SIDEBAND_EDGE_HZ = 2_500;
/** Seeded tilt of a block across its width, dB peak to peak (real blocks are flat to within a dB or two, and differ side to side). */
const DIGITAL_SIDEBAND_TILT_DB = 3;
/** Lowest sample rate at which the look-alike is rendered: the bands must sit below the Nyquist rate. */
export const DIGITAL_SIDEBAND_MIN_RATE_HZ = 450_000;
/** Loop lengths (samples; powers of two). */
export const DIGITAL_SIDEBAND_LOOP_LENGTH = 1 << 19;
export const HISS_LOOP_LENGTH = 1 << 18;
/** The scene jumps to a new seeded loop position after this many samples (a multiple of every FFT size the display uses). */
export const SIDEBAND_SEGMENT_SAMPLES = 1 << 15;
const HISS_BANDWIDTH_HZ = 15_000;
const PREEMPHASIS_TAU_S = 75e-6;

/** A small seeded generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A standard normal pair (Box-Muller) from a uniform generator. */
function gaussPair(rand: () => number): [number, number] {
  const r = Math.sqrt(-2 * Math.log(1 - rand()));
  const th = 2 * Math.PI * rand();

  return [r * Math.cos(th), r * Math.sin(th)];
}

/** In-place radix-2 inverse DFT (with the 1/N factor); the length must be a power of two. */
export function inverseFft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  // Inverse through the forward transform of the swapped real and imaginary parts
  const xr = im;
  const xi = re;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = xr[i] as number;
      xr[i] = xr[j] as number;
      xr[j] = tr;
      const ti = xi[i] as number;
      xi[i] = xi[j] as number;
      xi[j] = ti;
    }
  }
  const cosT = new Float64Array(n >> 1);
  const sinT = new Float64Array(n >> 1);
  for (let i = 0; i < n >> 1; i++) {
    cosT[i] = Math.cos((2 * Math.PI * i) / n);
    sinT[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const stride = n / len;
    for (let s = 0; s < n; s += len) {
      for (let k = 0; k < half; k++) {
        const wr = cosT[k * stride] as number;
        const wi = sinT[k * stride] as number;
        const a = s + k;
        const b = a + half;
        const br = xr[b] as number;
        const bi = xi[b] as number;
        const tr = br * wr - bi * wi;
        const ti = br * wi + bi * wr;
        xr[b] = (xr[a] as number) - tr;
        xi[b] = (xi[a] as number) - ti;
        xr[a] = (xr[a] as number) + tr;
        xi[a] = (xi[a] as number) + ti;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    xr[i] = (xr[i] as number) / n;
    xi[i] = (xi[i] as number) / n;
  }
}

/**
 * Complex baseband loop (interleaved I/Q, `DIGITAL_SIDEBAND_LOOP_LENGTH` samples at `rateHz`) of a digital sideband
 * look-alike around a carrier at 0 Hz of unit amplitude: noise-like and flat from 110 to 190 kHz each side, with the
 * power in the upper band `upperDbc` and in the lower band `lowerDbc` relative to the carrier.
 */
export function digitalSidebandLoop(rateHz: number, seed: number, lowerDbc: number, upperDbc: number): Float32Array {
  const n = DIGITAL_SIDEBAND_LOOP_LENGTH;
  const rand = seededRandom(seed);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let pUpper = 0;
  let pLower = 0;
  const tiltLower = (rand() - 0.5) * DIGITAL_SIDEBAND_TILT_DB;
  const tiltUpper = (rand() - 0.5) * DIGITAL_SIDEBAND_TILT_DB;
  const mid = 0.5 * (DIGITAL_SIDEBAND_LOW_HZ + DIGITAL_SIDEBAND_HIGH_HZ);
  const half = 0.5 * (DIGITAL_SIDEBAND_HIGH_HZ - DIGITAL_SIDEBAND_LOW_HZ);
  for (let k = 0; k < n; k++) {
    const f = (k < n / 2 ? k : k - n) * (rateHz / n);
    const af = Math.abs(f);
    if (af < DIGITAL_SIDEBAND_LOW_HZ || af > DIGITAL_SIDEBAND_HIGH_HZ) {
      continue;
    }
    const [g0, h0] = gaussPair(rand);
    // Raised-cosine edges and a linear-in-dB tilt across the block
    const inner = Math.min(af - DIGITAL_SIDEBAND_LOW_HZ, DIGITAL_SIDEBAND_HIGH_HZ - af);
    const edge = inner >= DIGITAL_SIDEBAND_EDGE_HZ ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * inner) / DIGITAL_SIDEBAND_EDGE_HZ);
    const tilt = 10 ** (((f > 0 ? tiltUpper : tiltLower) * ((af - mid) / half)) / 20);
    const g = g0 * edge * tilt;
    const h = h0 * edge * tilt;
    re[k] = g;
    im[k] = h;
    if (f > 0) {
      pUpper += g * g + h * h;
    } else {
      pLower += g * g + h * h;
    }
  }
  // Parseval: the mean power of the loop is the sum of |X|^2 over N^2
  const kUpper = Math.sqrt((10 ** (upperDbc / 10) * n * n) / pUpper);
  const kLower = Math.sqrt((10 ** (lowerDbc / 10) * n * n) / pLower);
  for (let k = 0; k < n; k++) {
    const f = k < n / 2 ? k : k - n;
    const s = f > 0 ? kUpper : kLower;
    re[k] = (re[k] as number) * s;
    im[k] = (im[k] as number) * s;
  }
  inverseFft(re, im);
  const out = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    out[2 * i] = re[i] as number;
    out[2 * i + 1] = im[i] as number;
  }

  return out;
}

/** Pre-emphasised, 15 kHz band-limited hiss at unit rms, `HISS_LOOP_LENGTH` samples at `rateHz` (a loop that joins seamlessly). */
export function hissLoop(rateHz: number, seed: number): Float32Array {
  const n = HISS_LOOP_LENGTH;
  const rand = seededRandom(seed);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 1; k <= n / 2; k++) {
    const f = k * (rateHz / n);
    if (f > HISS_BANDWIDTH_HZ) {
      break;
    }
    // Pre-emphasis magnitude of the 75 us network, and a short raised-cosine edge at the 15 kHz limit
    const emph = Math.sqrt(1 + (2 * Math.PI * f * PREEMPHASIS_TAU_S) ** 2);
    const edge = f < HISS_BANDWIDTH_HZ - 400 ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (f - (HISS_BANDWIDTH_HZ - 400))) / 400);
    const [g, h] = gaussPair(rand);
    re[k] = g * emph * edge;
    im[k] = h * emph * edge;
    // Hermitian partner, so the loop is real
    re[n - k] = re[k] as number;
    im[n - k] = -(im[k] as number);
  }
  re[n / 2] = 0;
  im[n / 2] = 0;
  inverseFft(re, im);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += (re[i] as number) ** 2;
  }
  const k = 1 / Math.sqrt(sum / n);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = (re[i] as number) * k;
  }

  return out;
}
