/**
 * Antenna-port background of the simulated radio: the external noise a real antenna delivers, and a sparse seeded set
 * of weak signals that are always somewhere in the band.
 *
 * Why it exists. The rftk ReceiverFrontend has the receiver's own noise (a terminated-input table, tuner only, plus the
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
