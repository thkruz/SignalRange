/**
 * Multipath channel of one simulated transmitter: the direct ray plus a few delayed reflections.
 *
 * Why it exists (blind trial 3, giveaway 2): a received FM station is never a clean, centred, symmetrical hump. Reflections
 * off buildings, ridges and the ground arrive some microseconds after the direct ray, and the sum of the rays is a
 * frequency-selective channel
 *
 *   H(f) = 1 + sum_k a_k exp(-j 2 pi f tau_k) exp(j phi_k)
 *
 * with a ripple across the 200 to 400 kHz the station occupies whose period is 1 / tau_k (2 MHz for 0.5 us, 125 kHz for
 * 8 us). It tilts the spectrum one way for one station and another way for the next, makes the shoulders jagged, and moves
 * as the rays' phases drift (a leaf, a vehicle, the antenna) or when the receiving antenna moves or turns. Rays are
 * seeded per station, 2 to 4 of them, delays 0.5 to 8 us, amplitudes -3 to -20 dB below the direct ray (the strongest
 * reflections are the exception), each ray's phase wanders slowly (periods of 120 to 600 s).
 *
 * Link to the bench: the scene only receives the bench's per-station antenna term (dB), not a position or a heading, so the
 * ray phases are tied to that term: phi_k = phi0_k + 2 pi kappa_k (term in dB) + a slow wander, with kappa_k 0.04 to 0.25 cycles
 * per dB, different per ray. Turning or moving a directional antenna changes its gain toward the station and so rotates
 * the phases; an antenna whose gain toward the station does not change leaves them alone (and then truly does not
 * change the channel in this model). The mapping is an engineering stand-in for path-length changes of a few
 * centimetres, not a computed geometry.
 *
 * The channel is applied to the station's whole signal (carrier, programme, RDS and digital sidebands) before it is added to
 * the scene, with whole-sample delays at the render rate (0.49 us at 2.048 MS/s; a ray shorter than half a sample is a
 * complex scalar). The mean power gain is 1, so the link budget of the station is unchanged on average; the level at
 * the carrier fades by the ray sum, as a real signal does.
 *
 * Receive only; numbers for the simulated receiver.
 */
import { unitHash } from './sim-programme-schedule';

export interface RaySpec {
  /** Delay behind the direct ray, s. */
  delayS: number;
  /** Amplitude relative to the direct ray (linear). */
  amp: number;
  /** Static phase, rad. */
  phase0: number;
  /** Phase change per dB of the bench's antenna term for the station, cycles per dB (signed). */
  kappa: number;
  /** Slow wander: amplitude rad, period s, phase rad. */
  wanderRad: number;
  wanderPeriodS: number;
  wanderPhase: number;
  /**
   * A momentary swell (a passing vehicle, a gust in the leaves): every `eventPeriodS` the ray grows by up to `eventAmp`
   * (relative) and turns by up to `eventRad` for `eventLenS` seconds, with a raised-cosine envelope. It tilts the
   * spectrum for a moment, so the two edges of a station do not move together.
   */
  eventPeriodS: number;
  eventLenS: number;
  eventOffsetS: number;
  eventAmp: number;
  eventRad: number;
}

/** Longest delay a ray can have, s. */
export const MULTIPATH_MAX_DELAY_S = 8e-6;

/** The seeded rays of one transmitter: 2 to 4, strongest first. `key` is the transmitter's own number. */
export function raysFor(seed: number, key: number): RaySpec[] {
  const u = (k: number): number => unitHash(seed, key, 700 + k);
  const count = 2 + Math.floor(u(0) * 2.999);
  const rays: RaySpec[] = [];
  for (let i = 0; i < count; i++) {
    const b = 10 * i;
    // The first ray is the strongest (-7 to -16 dB: a stronger one cuts a null across the station, which a received station seldom shows), the rest fall away to -20 dB
    const ampDb = i === 0 ? -(7 + 9 * u(b + 1)) : -(12 + 8 * u(b + 1));
    rays.push({
      delayS: 0.5e-6 * 16 ** u(b + 2),
      amp: 10 ** (ampDb / 20),
      phase0: 2 * Math.PI * u(b + 3),
      kappa: (u(b + 4) < 0.5 ? -1 : 1) * (0.04 + 0.21 * u(b + 5)),
      wanderRad: 0.3 + 1.2 * u(b + 6),
      // sim-tells-6: 120 to 600 s. With 8 to 60 s the channel moved 0.4 to 1.5 dB within one 11 s view (sideband block row sd
      // 0.5 to 1.2 dB, rows strongly correlated); six real captures at a fixed antenna move 0.07 to 0.15 dB
      wanderPeriodS: 120 + 480 * u(b + 7),
      wanderPhase: 2 * Math.PI * u(b + 8),
      // sim-tells-6: a swell every 90 to 300 s (was 17 to 57 s), so most views of a station show a settled channel
      eventPeriodS: 90 + 210 * u(b + 109),
      eventLenS: 1.5 + 3 * u(b + 110),
      eventOffsetS: 300 * u(b + 111),
      eventAmp: 0.6 + 1.2 * u(b + 112),
      eventRad: (u(b + 113) < 0.5 ? -1 : 1) * (0.8 + 1.6 * u(b + 114)),
    });
  }

  return rays;
}

/** The complex gain of one ray at time `tS` for the antenna term `termDb`: [re, im]. */
export function rayGain(r: RaySpec, tS: number, termDb: number): [number, number] {
  const c = (tS + r.eventOffsetS) % r.eventPeriodS;
  const env = c < r.eventLenS ? Math.sin((Math.PI * c) / r.eventLenS) ** 2 : 0;
  const phi = r.phase0 + 2 * Math.PI * r.kappa * termDb + r.wanderRad * Math.sin((2 * Math.PI * tS) / r.wanderPeriodS + r.wanderPhase) + r.eventRad * env;
  const amp = r.amp * (1 + r.eventAmp * env);

  return [amp * Math.cos(phi), amp * Math.sin(phi)];
}

/** Frequency response of the channel at offset `fHz` from the render centre... of the station carrier: the gain of the ray sum, dB. */
export function channelResponseDb(rays: readonly RaySpec[], fHz: number, tS: number, termDb: number): number {
  let re = 1;
  let im = 0;
  for (const r of rays) {
    const [gr, gi] = rayGain(r, tS, termDb);
    const a = -2 * Math.PI * fHz * r.delayS;
    re += gr * Math.cos(a) - gi * Math.sin(a);
    im += gr * Math.sin(a) + gi * Math.cos(a);
  }
  let p = 0;
  for (const r of rays) {
    p += r.amp * r.amp;
  }

  return 10 * Math.log10((re * re + im * im) / (1 + p));
}

/** The applied channel of one transmitter: keeps the tail of the previous block so that a delayed ray is continuous across blocks. */
export class MultipathChannel {
  private readonly gr_ = new Float64Array(8);
  private readonly gi_ = new Float64Array(8);
  private readonly delays_: number[] = [];
  private readonly hist_: Float32Array;
  private readonly maxDelay_: number;
  private readonly norm_: number;
  private primed_ = false;

  constructor(
    private readonly rays_: readonly RaySpec[],
    rateHz: number
  ) {
    let p = 0;
    let m = 0;
    for (const r of rays_) {
      const d = Math.round(r.delayS * rateHz);
      this.delays_.push(d);
      m = Math.max(m, d);
      p += r.amp * r.amp;
    }
    this.maxDelay_ = m;
    this.hist_ = new Float32Array(2 * Math.max(1, m));
    this.norm_ = 1 / Math.sqrt(1 + p);
  }

  /** Forget the history (the station was out of view for a while). */
  reset(): void {
    this.hist_.fill(0);
    this.primed_ = false;
  }

  /**
   * Adds the station signal `src` (n complex samples, interleaved) seen through the channel into `out`. `tS` is the time of the
   * block, `termDb` the bench's antenna term for this station.
   */
  apply(src: Float32Array, out: Float32Array, n: number, tS: number, termDb: number): void {
    const nm = this.norm_;
    const md = this.maxDelay_;
    const hist = this.hist_;
    const rays = this.rays_.length;
    const gr = this.gr_;
    const gi = this.gi_;
    for (let k = 0; k < rays; k++) {
      const [r0, i0] = rayGain(this.rays_[k] as RaySpec, tS, termDb);
      gr[k] = r0 * nm;
      gi[k] = i0 * nm;
    }
    const delays = this.delays_;
    // Samples that reach back before this block read the previous block's tail
    const head = Math.min(md, n);
    for (let j = 0; j < head; j++) {
      let yr = nm * (src[2 * j] as number);
      let yi = nm * (src[2 * j + 1] as number);
      for (let k = 0; k < rays; k++) {
        const d = delays[k] as number;
        let xr: number;
        let xi: number;
        if (j - d >= 0) {
          xr = src[2 * (j - d)] as number;
          xi = src[2 * (j - d) + 1] as number;
        } else {
          const h = 2 * (md + j - d);
          xr = hist[h] as number;
          xi = hist[h + 1] as number;
        }
        yr += (gr[k] as number) * xr - (gi[k] as number) * xi;
        yi += (gr[k] as number) * xi + (gi[k] as number) * xr;
      }
      out[2 * j] = (out[2 * j] as number) + yr;
      out[2 * j + 1] = (out[2 * j + 1] as number) + yi;
    }
    const d0 = (delays[0] ?? 0) as number;
    const d1 = (delays[1] ?? 0) as number;
    const d2 = (delays[2] ?? 0) as number;
    const d3 = (delays[3] ?? 0) as number;
    const g0r = (gr[0] ?? 0) as number;
    const g0i = (gi[0] ?? 0) as number;
    const g1r = (gr[1] ?? 0) as number;
    const g1i = (gi[1] ?? 0) as number;
    const g2r = (gr[2] ?? 0) as number;
    const g2i = (gi[2] ?? 0) as number;
    const g3r = (gr[3] ?? 0) as number;
    const g3i = (gi[3] ?? 0) as number;
    // Unused rays have zero gain and delay 0 (they read the current sample, adding nothing)
    for (let j = head; j < n; j++) {
      const s0r = src[2 * j] as number;
      const s0i = src[2 * j + 1] as number;
      const a = 2 * (j - d0);
      const b = 2 * (j - d1);
      const c = 2 * (j - d2);
      const e = 2 * (j - d3);
      const ar = src[a] as number;
      const ai = src[a + 1] as number;
      const br = src[b] as number;
      const bi = src[b + 1] as number;
      const cr = src[c] as number;
      const ci = src[c + 1] as number;
      const er = src[e] as number;
      const ei = src[e + 1] as number;
      out[2 * j] = (out[2 * j] as number) + nm * s0r + g0r * ar - g0i * ai + g1r * br - g1i * bi + g2r * cr - g2i * ci + g3r * er - g3i * ei;
      out[2 * j + 1] = (out[2 * j + 1] as number) + nm * s0i + g0r * ai + g0i * ar + g1r * bi + g1i * br + g2r * ci + g2i * cr + g3r * ei + g3i * er;
    }
    // Keep the last maxDelay samples of this block
    if (md > 0) {
      if (n >= md) {
        hist.set(src.subarray(2 * (n - md), 2 * n));
      } else {
        hist.copyWithin(0, 2 * n, 2 * md);
        hist.set(src.subarray(0, 2 * n), 2 * (md - n));
      }
    }
    this.primed_ = true;
  }

  get primed(): boolean {
    return this.primed_;
  }
}
