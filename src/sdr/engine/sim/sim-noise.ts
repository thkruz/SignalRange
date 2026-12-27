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

/**
 * Skirts of each block, dB per kHz, seeded per station. Measured on the averaged traces of six real stations (blind trial 4,
 * 2026-12-18; numbers only, no trace kept): outer skirts fall 1.8 to 3.2 dB/kHz (one 7), inner skirts 0.2 to 7, so the gap
 * between the analog signal and a block is never as clean as a square edge makes it.
 */
const DIGITAL_SIDEBAND_OUTER_SLOPE_DB_PER_KHZ: readonly [number, number] = [2.6, 4.5];
const DIGITAL_SIDEBAND_INNER_SLOPE_DB_PER_KHZ: readonly [number, number] = [2, 6];
/** Skirts are cut where they reach this far below the block (dB). */
const DIGITAL_SIDEBAND_SKIRT_DEPTH_DB = 30;
/**
 * Inner edges of the service modes, Hz: the hybrid main mode starts at 129.4 kHz; the extended modes add partitions down to
 * 122.5, 115.6 and 101.5 kHz. Real traces showed inner edges at 128.8 to 129.8 kHz and one station at 115.1 to 115.6 kHz;
 * outer edges 198.6 to 199.6 kHz. Most stations use the main mode.
 */
const DIGITAL_SIDEBAND_INNER_EDGES_HZ: readonly number[] = [129_400, 129_400, 129_400, 129_400, 129_400, 129_400, 122_500, 115_600];
const DIGITAL_SIDEBAND_OUTER_EDGE_HZ = 197_400;
/** Slow ripple across a block, dB peak (real tops showed 0.1 to 0.4 dB rms after removing the tilt), periods of 15 to 35 kHz. */
const DIGITAL_SIDEBAND_RIPPLE_DB = 0.5;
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

/**
 * A unit phasor of seeded random phase, for the lines of a noise store built in the frequency domain (sim-tells-5,
 * blind trial 5: "fine vertical ribbing" in the digital sideband blocks and "faint vertical grain" in the background).
 * A store is periodic, so each of its lines keeps its amplitude for ever; with Gaussian (Rayleigh-amplitude) lines the
 * long-run power in a display column is the sum of the 100-odd line powers it holds, a fixed pattern of about 0.35 dB
 * rms that the waterfall shows as columns (measured on the rendered scene: time-mean column ripple 0.42 dB against
 * 0.25 dB for independent rows). Equal amplitudes with random phases (a random-phase multisine) give the same
 * Gaussian-looking samples and the same short-time spectra, but every column has the same long-run power. Two uniform
 * draws, as `gaussPair` takes, so the seeded draws after the lines stay where they were.
 */
function phasorPair(rand: () => number): [number, number] {
  rand();
  const th = 2 * Math.PI * rand();

  return [Math.cos(th), Math.sin(th)];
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
export function digitalSidebandLoop(rateHz: number, seed: number, lowerDbc: number, upperDbc: number, innerEdgeHz?: number): Float32Array {
  const n = DIGITAL_SIDEBAND_LOOP_LENGTH;
  const rand = seededRandom(seed);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let pUpper = 0;
  let pLower = 0;
  const tiltLower = (rand() - 0.5) * DIGITAL_SIDEBAND_TILT_DB;
  const tiltUpper = (rand() - 0.5) * DIGITAL_SIDEBAND_TILT_DB;
  // Seeded geometry: the service mode's inner edge, the outer edge within half a kilohertz, skirt slopes and a slow ripple
  const seededLowHz = DIGITAL_SIDEBAND_INNER_EDGES_HZ[Math.floor(rand() * DIGITAL_SIDEBAND_INNER_EDGES_HZ.length)] as number;
  const lowHz = innerEdgeHz ?? seededLowHz;
  const highHz = DIGITAL_SIDEBAND_OUTER_EDGE_HZ + rand() * 800;
  const span = (r: readonly [number, number]): number => r[0] + rand() * (r[1] - r[0]);
  const slopeOut = span(DIGITAL_SIDEBAND_OUTER_SLOPE_DB_PER_KHZ) / 1000;
  const slopeIn = span(DIGITAL_SIDEBAND_INNER_SLOPE_DB_PER_KHZ) / 1000;
  // Periods of 15 to 35 kHz, two to four across a block: at 4 to 13 kHz (until sim-tells-5) the ripple drew fine columns down
  // the waterfall that real blocks do not show (time-mean column ripple of real blocks is at the noise limit)
  const rippleHz = 15_000 + rand() * 20_000;
  const ripplePhase = rand() * 2 * Math.PI;
  const lowestHz = lowHz - DIGITAL_SIDEBAND_SKIRT_DEPTH_DB / slopeIn;
  const highestHz = highHz + DIGITAL_SIDEBAND_SKIRT_DEPTH_DB / slopeOut;
  const mid = 0.5 * (lowHz + highHz);
  const half = 0.5 * (highHz - lowHz);
  for (let k = 0; k < n; k++) {
    const f = (k < n / 2 ? k : k - n) * (rateHz / n);
    const af = Math.abs(f);
    if (af < lowestHz || af > highestHz) {
      continue;
    }
    const [g0, h0] = phasorPair(rand);
    // Linear-in-dB skirts outside the block, a slow ripple and a linear-in-dB tilt across it
    const skirtDb = af < lowHz ? (lowHz - af) * slopeIn : af > highHz ? (af - highHz) * slopeOut : 0;
    const rippleDb = DIGITAL_SIDEBAND_RIPPLE_DB * Math.sin((2 * Math.PI * af) / rippleHz + ripplePhase + (f > 0 ? 0 : 1.3));
    const edge = 10 ** ((rippleDb - skirtDb) / 20);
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

/** Lower and upper edges of the multiplex energy loop, Hz (stereo difference highs, clipper products, RDS skirts). */
const MULTIPLEX_LOW_HZ = 16_000;
const MULTIPLEX_HIGH_HZ = 58_000;

/**
 * Unit-rms real noise loop (`HISS_LOOP_LENGTH` samples at `rateHz`) from 16 to 58 kHz of composite baseband, falling 6 dB
 * per octave: the energy a processed broadcast composite carries above the audio band. In FM it gives the smooth skirt
 * from the edge of the deviation out to about 110 kHz that real stations show.
 */
export function multiplexLoop(rateHz: number, seed: number): Float32Array {
  const n = HISS_LOOP_LENGTH;
  const rand = seededRandom(seed);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 1; k < n / 2; k++) {
    const f = k * (rateHz / n);
    if (f < MULTIPLEX_LOW_HZ - 2_000 || f > MULTIPLEX_HIGH_HZ + 2_000) {
      continue;
    }
    const lo = f < MULTIPLEX_LOW_HZ ? 0.5 + 0.5 * Math.cos((Math.PI * (MULTIPLEX_LOW_HZ - f)) / 2_000) : 1;
    const hi = f > MULTIPLEX_HIGH_HZ ? 0.5 + 0.5 * Math.cos((Math.PI * (f - MULTIPLEX_HIGH_HZ)) / 2_000) : 1;
    const [g, h] = phasorPair(rand);
    const w = (lo * hi * MULTIPLEX_LOW_HZ) / f;
    re[k] = g * w;
    im[k] = h * w;
    re[n - k] = re[k] as number;
    im[n - k] = -(im[k] as number);
  }
  inverseFft(re, im);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += (re[i] as number) ** 2;
  }
  const kk = 1 / Math.sqrt(sum / n);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = (re[i] as number) * kk;
  }

  return out;
}

/**
 * Nonverbal stand-in for a captioned NFM transmission. Seed a periodic 300–3000 Hz noise band,
 * then vary the deviation at a syllable-like cadence. Built once per station, outside the IQ loop.
 */
export function captionModulation(rateHz: number, seed: number): Float32Array {
  const n = 1 << 16;
  const rand = seededRandom(seed);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = Math.ceil((300 * n) / rateHz); k <= Math.floor((3000 * n) / rateHz); k++) {
    const [a, b] = gaussPair(rand);
    re[k] = re[n - k] = a;
    im[k] = b;
    im[n - k] = -b;
  }
  inverseFft(re, im);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const phase = (2 * Math.PI * i) / n;
    re[i] *= 0.65 - 0.35 * Math.cos(6 * phase + Math.sin(phase));
    peak = Math.max(peak, Math.abs(re[i]));
  }

  return Float32Array.from(re, (v) => v / peak);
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

/** Length of the antenna-port noise store, samples (a power of two; the scene reads it from seeded jumps). */
export const AMBIENT_LOOP_LENGTH = 1 << 19;
/** Length of a weak-signal store, samples. */
export const WEAK_LOOP_LENGTH = 1 << 18;
/** Offset from the tuned centre at which the antenna-port noise has its stated density, Hz (inside the clean part of the passband). */
const AMBIENT_REFERENCE_OFFSET_HZ = 220_000;
/** Passband curvature of the simulated receiver, dB: centre above the band edge (the real dongle shows a hump of 1.5 to 2.5 dB). */
const AMBIENT_HUMP_DB = 2;
/** Slow ripple of the passband, dB peak. */
const AMBIENT_RIPPLE_DB = 0.45;

/**
 * Antenna-port noise store: complex white Gaussian noise of unit density at `AMBIENT_REFERENCE_OFFSET_HZ` from the
 * centre (mean power 1 where the shape is 0 dB), with the gentle passband curvature and ripple of the real dongle:
 * a hump of about 2 dB at the centre of the band and a seeded ripple of a few tenths of a dB with periods of 300 to
 * 900 kHz. The shape is built here, in the frequency domain, because the library's front end does not have it yet
 * (see the report: rftk rx-frontend needs a passband response in the profile). Periodic in `AMBIENT_LOOP_LENGTH`.
 */
export function ambientNoiseLoop(rateHz: number, seed: number): Float32Array {
  const n = AMBIENT_LOOP_LENGTH;
  const rand = seededRandom(seed);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const p1 = 3e5 + 4e5 * rand();
  const p2 = 6e5 + 3e5 * rand();
  const ph1 = 2 * Math.PI * rand();
  const ph2 = 2 * Math.PI * rand();
  const half = rateHz / 2;
  const shape = (f: number): number =>
    AMBIENT_HUMP_DB * (1 - (f / half) ** 2) + AMBIENT_RIPPLE_DB * (Math.sin((2 * Math.PI * f) / p1 + ph1) + 0.6 * Math.sin((2 * Math.PI * f) / p2 + ph2));
  const ref = shape(AMBIENT_REFERENCE_OFFSET_HZ);
  let p0 = 0;
  for (let k = 0; k < n; k++) {
    const f = (k < n / 2 ? k : k - n) * (rateHz / n);
    const [g, h] = phasorPair(rand);
    p0 += g * g + h * h;
    const a = 10 ** ((shape(f) - ref) / 20);
    re[k] = g * a;
    im[k] = h * a;
  }
  // Unit mean power where the shape is the reference: the Parseval sum of the unshaped draws is n * (n * 1)
  const s = Math.sqrt((n * n) / p0);
  for (let k = 0; k < n; k++) {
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

/**
 * A weak distant broadcast signal look-alike: noise-like energy in a bell-shaped band of +-`halfWidthHz` (what a
 * heavily modulated FM carrier looks like on a spectrum display) with a carrier line 10 dB under the total. Total
 * mean power 1 (scale it by the level). Cannot be demodulated. Periodic in `WEAK_LOOP_LENGTH`.
 */
export function weakSignalLoop(rateHz: number, seed: number, halfWidthHz: number, carrierFraction = 0.1): Float32Array {
  const n = WEAK_LOOP_LENGTH;
  const rand = seededRandom(seed);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let p = 0;
  for (let k = 1; k < n; k++) {
    const f = (k < n / 2 ? k : k - n) * (rateHz / n);
    const x = Math.abs(f) / halfWidthHz;
    if (x >= 1) {
      continue;
    }
    // Raised cosine of the power: flat-ish top and soft shoulders, the shape of an FM station at the edge of reception
    const a = Math.sqrt(0.5 + 0.5 * Math.cos(Math.PI * x ** 1.5));
    const [g, h] = phasorPair(rand);
    re[k] = g * a;
    im[k] = h * a;
    p += (g * a) ** 2 + (h * a) ** 2;
  }
  const kNoise = Math.sqrt(((1 - carrierFraction) * n * n) / p);
  for (let k = 1; k < n; k++) {
    re[k] = (re[k] as number) * kNoise;
    im[k] = (im[k] as number) * kNoise;
  }
  re[0] = Math.sqrt(carrierFraction) * n;
  inverseFft(re, im);
  const out = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    out[2 * i] = re[i] as number;
    out[2 * i + 1] = im[i] as number;
  }

  return out;
}

/** Length of the receiver texture store, samples. */
export const TEXTURE_LOOP_LENGTH = 1 << 18;
/** Grid of the fine floor pattern, Hz (one display bin). */
const TEXTURE_FINE_HZ = 500;
/** Grid of the mid-scale floor pattern, Hz. */
const TEXTURE_MID_HZ = 6_000;
/** Share of the mid-scale pattern in the texture density. */
const TEXTURE_MID_SHARE = 0.3;

/**
 * Receiver floor texture store (sim-empty): complex Gaussian noise of mean power 1 whose density is a fixed random pattern
 * across the band, mean 1: an exponential draw every 500 Hz (one display bin) and a gentler gamma(2) draw every 6 kHz,
 * interpolated. Added a few percent under the floor it gives the uneven, stationary background of the real dongle: the
 * time-mean floor of real empty views varies by 0.09 to 0.22 dB rms from bin to bin, and that pattern sits at the same
 * offsets from the tuned centre in views at different frequencies (correlation 0.15 to 0.8), so it is the receiver's.
 */
export function floorTextureLoop(rateHz: number, seed: number): Float32Array {
  const n = TEXTURE_LOOP_LENGTH;
  const rand = seededRandom(seed);
  const grid = (stepHz: number, draw: () => number): ((f: number) => number) => {
    const m = Math.ceil(rateHz / stepHz) + 2;
    const v = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      v[i] = draw();
    }

    return (f: number): number => {
      const x = (f + rateHz / 2) / stepHz;
      const i = Math.max(0, Math.min(m - 2, Math.floor(x)));
      const w = Math.min(1, Math.max(0, x - i));

      return (1 - w) * (v[i] as number) + w * (v[i + 1] as number);
    };
  };
  const expo = (): number => -Math.log(1 - rand() * 0.999999);
  const fine = grid(TEXTURE_FINE_HZ, expo);
  const mid = grid(TEXTURE_MID_HZ, () => (expo() + expo()) / 2);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let p = 0;
  for (let k = 0; k < n; k++) {
    const f = (k < n / 2 ? k : k - n) * (rateHz / n);
    const d = (1 - TEXTURE_MID_SHARE) * fine(f) + TEXTURE_MID_SHARE * mid(f);
    const [g, h] = phasorPair(rand);
    const a = Math.sqrt(d);
    re[k] = g * a;
    im[k] = h * a;
    p += (g * a) ** 2 + (h * a) ** 2;
  }
  const s = Math.sqrt((n * n) / p);
  for (let k = 0; k < n; k++) {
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

/**
 * A weak distant FM station look-alike (sim-empty): a carrier frequency-modulated, 75 kHz peak, by programme-like noise
 * (band-limited to about 12 kHz) whose loudness moves in passages of 4 to 20 ms. On the display its energy wanders across
 * the band from row to row (patch row-to-row spread 0.45 to 1.0 dB). Its loudness is set by the width of the real patches:
 * about 22 kHz rms deviation, seldom quiet. The first version had a quarter of its
 * passages near-silent (2 to 8 percent of full loudness) and 31 kHz rms deviation, as a strong local station has: the time
 * spent at the carrier drew a cusp 3 to 4 dB high and 10 kHz wide on top of the rise and a bright column down the
 * waterfall, and the patch was 88 to 102 kHz wide (real 75 to 89 kHz). Mean power 1.
 * Periodic in `WEAK_FM_LOOP_LENGTH`, half a second at 2.048 MS/s, so its time-mean spectrum is smooth.
 */
export const WEAK_FM_LOOP_LENGTH = 1 << 20;
/** Share of the passages of the weak FM station that are quiet (a quarter to a half of the loud deviation, never silent). */
export const WEAK_FM_QUIET_SHARE = 0.01;
export function weakFmLoop(rateHz: number, seed: number, loudRms = 0.29): Float32Array {
  const n = WEAK_FM_LOOP_LENGTH;
  const rand = seededRandom(seed);
  // Programme: white noise low-passed (two one-pole sections at about 12 kHz), scaled per passage
  const alpha = 1 - Math.exp((-2 * Math.PI * 12_000) / rateHz);
  const m = new Float64Array(n);
  let y1 = 0;
  let y2 = 0;
  let acc = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      y1 += alpha * (gaussPair(rand)[0] - y1);
      y2 += alpha * (y1 - y2);
      if (pass === 1) {
        m[i] = y2;
        acc += y2 * y2;
      }
    }
  }
  const norm = 1 / Math.sqrt(acc / n);
  let i = 0;
  while (i < n) {
    const len = Math.min(n - i, Math.round(rateHz * (0.004 + 0.016 * rand())));
    const quiet = rand() < WEAK_FM_QUIET_SHARE;
    const g0 = quiet ? loudRms * (0.25 + 0.3 * rand()) : loudRms * (0.92 + 0.16 * rand());
    for (let k = 0; k < len; k++) {
      // Short ramps between passages, no clicks
      const ramp = Math.min(1, k / 200, (len - k) / 200);
      m[i + k] = Math.max(-1, Math.min(1, (m[i + k] as number) * norm * g0 * (0.3 + 0.7 * ramp)));
    }
    i += len;
  }
  // Integrate to phase; the loop closes because the mean instantaneous frequency is removed
  let mean = 0;
  for (let k = 0; k < n; k++) {
    mean += m[k] as number;
  }
  mean /= n;
  const dev = (2 * Math.PI * 75_000) / rateHz;
  const out = new Float32Array(2 * n);
  let ph = 0;
  for (let k = 0; k < n; k++) {
    out[2 * k] = Math.cos(ph);
    out[2 * k + 1] = Math.sin(ph);
    ph += dev * ((m[k] as number) - mean);
  }

  return out;
}
