/**
 * Circular-polarization loss of a receive antenna from its polarization purity (phase 51 ANT-POL-01).
 *
 * An antenna whose circular polarization has axial ratio r (linear, >= 1) receives an ideal circular wave of the
 * same hand with efficiency (1 + r)^2 / (2 (1 + r^2)) and the opposite hand with (r - 1)^2 / (2 (1 + r^2)): the
 * ideal-wave case of the polarization efficiency between two elliptical polarizations (Stutzman, Polarization in
 * Electromagnetic Systems, ch. 4; Ludwig 1973). r = 1 gives 0 dB and total rejection; r -> infinity (linear) gives
 * 3 dB for both hands.
 *
 * Approximation (known-deviations DEV-ANT-POL-02): the arriving wave is ideal circular, so only the receive
 * antenna's axial ratio counts.
 */

/** Axial ratio (linear) of an antenna whose opposite-hand loss is `crossLossDb` for an ideal circular wave */
export function axialRatioFromCrossPolLoss(crossLossDb: number): number {
  // (r - 1)^2 = 2 rho (1 + r^2)  =>  (1 - 2 rho) r^2 - 2 r + (1 - 2 rho) = 0, larger root
  const rho = 10 ** (-crossLossDb / 10);
  const a = 1 - 2 * rho;
  if (a <= 0) return Number.POSITIVE_INFINITY;

  return (1 + Math.sqrt(1 - a * a)) / a;
}

/** Loss (dB) receiving an ideal circular wave of the same hand (`matched`) or the opposite hand */
export function circularPolarizationLossDb(axialRatio: number, matched: boolean): number {
  if (!Number.isFinite(axialRatio)) return 10 * Math.log10(2);
  const r = axialRatio;
  const rho = (matched ? r + 1 : r - 1) ** 2 / (2 * (1 + r * r));

  return -10 * Math.log10(rho);
}
