/**
 * Antenna-port background of the simulated radio: the external noise a real antenna delivers, and a sparse seeded set
 * of weak signals that are always somewhere in the band.
 *
 * Why it exists. The rftk RtlSdrFrontend has the receiver's own noise (a terminated-input table, tuner only, plus the
 * ADC) but nothing that arrives through the antenna, so the simulated floor was flat, gain independent below about
 * 28 dB and 9 to 10 dB under the real dongle (blind trial 2, empty-band pictures). Real noise at the port is
 *   N(f) = k T0 * Fa(f) * G_antenna(f)             [W/Hz]
 * with Fa the external noise factor (ITU-R P.372 form: Fa = c - d log10 f_MHz, residential man-made c = 72.5,
 * d = 27.7 dB, which gives 17 dB at 100 MHz; galactic noise 52 - 23 log10 f_MHz gives 6 dB, so man-made dominates)
 * and G_antenna the bench's antenna and feed term (the same term the stations use, so removing the antenna drops
 * the noise and the stations together, and leaves the receiver's own noise).
 *
 * What is measured, and what is not. The real V3 on the owner's bench shows a floor about 30 dB above what
 * P.372 residential noise predicts at the port (floor -73.1 dBFS display units at 3.7 dB gain, rising 1 dB per dB,
 * see RESULT.md). The excess is a site figure: the likely sources are the strong broadcast stations the dongle's
 * tuner sees across its input (intermodulation and reciprocal-mixing skirts, which scale with gain like noise),
 * and computer and USB noise picked up in the near field. They are not separated here. `AMBIENT_FA_DB` is therefore
 * an empirical site factor referred to the antenna port, not a P.372 value; the frequency slope uses the P.372
 * man-made slope (d = 27.7 dB per decade) because that is the only dependence with a published source.
 */
import { seededRandom, WEAK_LOOP_LENGTH } from './sim-noise';

/** Empirical effective external noise factor at the reference frequency, dB above kT0, with the default bench term in front of it. */
export const AMBIENT_FA_DB = 53.2;
export const AMBIENT_FA_REF_HZ = 98e6;
/** ITU-R P.372 man-made noise slope, dB per decade of frequency. */
export const AMBIENT_FA_SLOPE_DB_PER_DECADE = 27.7;
/** kT0 at 290 K, dBm per Hz. */
export const KT0_DBM_PER_HZ = -173.98;
/** Term used before the bench has sent a table (the mean of the default-bench broadcast terms), dB. */
export const AMBIENT_DEFAULT_TERM_DB = -11;

/** Effective external noise factor at the antenna port, dB above kT0 (without the antenna term). */
export function externalNoiseFigureDb(frequencyHz: number): number {
  return AMBIENT_FA_DB - AMBIENT_FA_SLOPE_DB_PER_DECADE * Math.log10(Math.max(1e6, frequencyHz) / AMBIENT_FA_REF_HZ);
}

/** Noise density at the antenna port at `frequencyHz` after the antenna term `termDb`, dBm per Hz. */
export function ambientDensityDbmPerHz(frequencyHz: number, termDb: number): number {
  return KT0_DBM_PER_HZ + externalNoiseFigureDb(frequencyHz) + termDb;
}

export interface WeakSignalPlan {
  id: string;
  frequencyHz: number;
  halfWidthHz: number;
  /** Peak-of-band density above the noise density, dB. */
  excessDb: number;
  fadeDepthDb: number;
  fadePeriodS: number;
  fadePhaseRad: number;
  /** Seeded start phase of the stream's loop jumps. */
  key: number;
}

export const WEAK_HALF_WIDTHS_HZ: readonly number[] = [70_000, 85_000, 100_000];
const WEAK_CANDIDATES = 22;
const WEAK_PRESENT = 0.5;
const WEAK_KEEP_CLEAR_HZ = 450_000;

/**
 * The seeded set of weak signals: absolute frequencies on a 200 kHz grid from 87.9 to 107.9 MHz, fixed by the seed
 * (the same at every tuning, so a signal seen at one tuning is at the same place at the next), none within 450 kHz
 * of a scene station. About half the grid slots are occupied; levels from 2 to 12 dB above the noise.
 */
export function weakSignalPlan(seed: number, occupiedHz: readonly number[]): WeakSignalPlan[] {
  const rand = seededRandom((seed ^ 0x5eed0001) >>> 0);
  const plan: WeakSignalPlan[] = [];
  for (let i = 0; i < WEAK_CANDIDATES; i++) {
    const slot = Math.floor(rand() * 101);
    const present = rand() < WEAK_PRESENT;
    const hw = WEAK_HALF_WIDTHS_HZ[Math.floor(rand() * WEAK_HALF_WIDTHS_HZ.length)] as number;
    const excess = 2 + 10 * rand() ** 1.5;
    const fadeDepth = 0.5 + 1.5 * rand();
    const fadePeriod = 20 + 70 * rand();
    const fadePhase = 2 * Math.PI * rand();
    const key = Math.floor(rand() * 2 ** 31);
    const f = 87.9e6 + slot * 200e3;
    if (!present || occupiedHz.some((o) => Math.abs(o - f) < WEAK_KEEP_CLEAR_HZ) || plan.some((p) => Math.abs(p.frequencyHz - f) < 300_000)) {
      continue;
    }
    plan.push({
      id: `weak-${(f / 1e5).toFixed(0)}`,
      frequencyHz: f,
      halfWidthHz: hw,
      excessDb: excess,
      fadeDepthDb: fadeDepth,
      fadePeriodS: fadePeriod,
      fadePhaseRad: fadePhase,
      key,
    });
  }

  return plan;
}

/** Isotropic level of a weak signal, dBm (before the antenna term): its band power for the stated peak excess over the noise density. */
export function weakSignalLevelDbm(w: WeakSignalPlan): number {
  return KT0_DBM_PER_HZ + externalNoiseFigureDb(w.frequencyHz) + 10 * Math.log10(2 * w.halfWidthHz) + w.excessDb - 3;
}

export const WEAK_LOOP_SAMPLES = WEAK_LOOP_LENGTH;
