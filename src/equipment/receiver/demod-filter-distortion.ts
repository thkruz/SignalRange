/**
 * What the filters between the front-end noise and the demodulator (IF filter bank, notches) do to the
 * decision-point SNR of a root-raised-cosine carrier (phase 51 MODEM-BW-01).
 *
 * Model. The transmit and receive filters are root raised cosine, so with no other filter the end-to-end pulse
 * spectrum is a raised cosine RC(f) with roll-off a, which meets the Nyquist criterion: sampled once a symbol
 * it has no intersymbol interference (ISI). A filter with power response F(f) between the noise input and the
 * demodulator makes the pulse spectrum G(f) = RC(f) sqrt(F(f)) and the noise spectrum at the decision point
 * N0 RC(f) F(f). Sampling folds both into one Nyquist zone, [-Rs/2, Rs/2]:
 *   Gf(f) = sum_m G(f + m Rs),  Nf(f) = sum_m RC(f + m Rs) F(f + m Rs).
 * In units where the unfiltered values are 1, over the zone (mean over f):
 *   desired sample S = mean(Gf)^2, noise N = mean(Nf), ISI = mean(Gf^2) - mean(Gf)^2 (Parseval).
 *
 * Two receivers:
 * - 'none' (matched filter and sampler only): SNR = S / (N / (Es/N0) + ISI).
 * - 'mmse' (infinite-length MMSE linear equalizer): SNR = 1 / mean(1 / (1 + SNR(f))) - 1, with
 *   SNR(f) = (Es/N0) Gf^2 / Nf (Proakis and Salehi, Digital Communications, 5th ed., sec. 9.4-2: the
 *   minimum MSE of the infinite linear equalizer and its unbiased output SNR (1 - J_min) / J_min).
 *
 * A notch acts after the noise is added, so it cuts signal and noise together and an equalizer gets the SNR in
 * that slice back. Spectrum the IF filter removes from the Nyquist zone is gone for both receivers.
 *
 * Approximation (known-deviations DEV-MODEM-EQ-01): amplitude response only (the filters' group delay is not
 * modelled), and interference counted in Es/N0 is treated as white noise entering before the filters.
 */

/** Demodulator equalization: professional satellite modems equalize, hobbyist SDR software here does not */
export type DemodEqualizer = 'mmse' | 'none';

export interface DemodFilterDistortion {
  /** Decision-point SNR, linear */
  snrLinear: number;
  /** Desired-sample power, relative to the unfiltered carrier */
  signalRel: number;
  /** Noise power at the decision point, relative to unfiltered */
  noiseRel: number;
  /** ISI power, relative to the unfiltered desired sample */
  isiRel: number;
}

const ZONE_POINTS = 2048;

/** Raised cosine of unit peak, frequency in units of Rs */
function raisedCosine(u: number, rollOff: number): number {
  const a = Math.abs(u);
  const inner = (1 - rollOff) / 2;
  const outer = (1 + rollOff) / 2;
  if (a <= inner) return 1;
  if (a >= outer || rollOff === 0) return 0;

  return 0.5 * (1 + Math.cos((Math.PI / rollOff) * (a - inner)));
}

/**
 * Decision-point SNR of a carrier through filters with power response `powerResponse(offsetHz)` (offset from
 * the carrier centre), given its Es/N0 with no filter (linear).
 */
export function demodFilterDistortion(
  esN0Linear: number,
  powerResponse: (offsetHz: number) => number,
  symbolRate: number,
  rollOff: number,
  equalizer: DemodEqualizer
): DemodFilterDistortion {
  let sumG = 0;
  let sumG2 = 0;
  let sumN = 0;
  let sumMmse = 0;
  for (let i = 0; i < ZONE_POINTS; i++) {
    const u = -0.5 + (i + 0.5) / ZONE_POINTS;
    let g = 0;
    let n = 0;
    for (let m = -1; m <= 1; m++) {
      const rc = raisedCosine(u + m, rollOff);
      if (rc === 0) continue;
      const f = Math.max(0, powerResponse((u + m) * symbolRate));
      g += rc * Math.sqrt(f);
      n += rc * f;
    }
    sumG += g;
    sumG2 += g * g;
    sumN += n;
    const snrF = n > 0 ? (esN0Linear * g * g) / n : 0;
    sumMmse += 1 / (1 + snrF);
  }
  const meanG = sumG / ZONE_POINTS;
  const signalRel = meanG * meanG;
  const noiseRel = sumN / ZONE_POINTS;
  const isiRel = Math.max(0, sumG2 / ZONE_POINTS - signalRel);

  let snrLinear: number;
  if (equalizer === 'mmse') {
    snrLinear = Math.max(0, ZONE_POINTS / sumMmse - 1);
  } else {
    const denominator = noiseRel / esN0Linear + isiRel;
    snrLinear = denominator > 0 ? signalRel / denominator : esN0Linear;
  }

  return { snrLinear, signalRel, noiseRel, isiRel };
}
