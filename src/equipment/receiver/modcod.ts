/**
 * @file MODCOD thresholds and coded error curves (phase 19.5).
 *
 * One table decides when a modem can lock and how many frames it loses: the
 * DVB-S2 quasi-error-free (QEF) Es/N0 for each modulation and code rate,
 * ETSI EN 302 307-1 V1.2.1 (2009-08) Table 13 (AWGN, normal 64 800-bit
 * FECFRAME, PER 1e-7), plus the 1.0 dB implementation loss the phase 19 plan
 * adopts (Q4). The noise bandwidth is the symbol rate (a matched filter), so
 * Es/N0 = C / (k T Rs) and the carrier's occupied bandwidth is Rs (1 + roll-off).
 *
 * The engine's legacy labels map onto a DVB-S2 MODCOD: QPSK -> QPSK, 8QAM ->
 * 8PSK, 16QAM -> 16APSK, BPSK -> QPSK of the same code rate 3.01 dB lower in
 * Es/N0 (BPSK carries one bit per symbol at the same Eb/N0). Code rates the
 * table lacks (7/8 everywhere, 1/2 for 8PSK and 16APSK) are interpolated or
 * extrapolated linearly in code rate from the two nearest table entries.
 *
 * The coded packet-error curve is one representative LDPC + BCH waterfall
 * shape (PER falls from 1e-1 to 1e-7 over about 0.6 dB, as the 64 800-bit
 * curves do) anchored at each MODCOD's practical threshold; it is not a
 * per-MODCOD simulation (DEV-MODEM-06 in docs/known-deviations.md).
 */

import { FECType, ModulationType } from '@app/types';
import {
  bpskBitErrorRate,
  codeRateValue,
  DVB_S2_QEF_ES_N0_DB,
  type Dvbs2CodeRate,
  dvbS2PlFrameRateHz,
  dvbS2QefEsN0Db,
  esN0DbFromCnDb,
  mpskBitErrorRateApprox,
  powerRatioToDb,
  qpskBitErrorRate,
  raisedCosinePowerIntegralHz,
  informationRateBps as rftkInformationRateBps,
  requiredCnDb as rftkRequiredCnDb,
  squareQamBitErrorRateApprox,
  symbolRateFromOccupiedBandwidthHz,
} from '@rftk';

export { erfc, qFunction } from '@rftk';

/** DVB-S2 roll-off the engine's carriers use (the analyzer draws them with alpha 0.2 too) */
export const DVB_S2_ROLL_OFF = 0.2;

/** Implementation loss added to the ideal Table 13 threshold (plan Q4) */
export const IMPLEMENTATION_LOSS_DB = 1.0;

/** Lock acquires at threshold + this and drops at threshold - this */
export const LOCK_HYSTERESIS_DB = 0.5;

/** A locked carrier with less margin than this over its threshold reads "degraded" */
export const DEGRADED_MARGIN_DB = 1.0;

/** Margin a degraded carrier must regain before it reads "good" again */
export const DEGRADED_RECOVERY_MARGIN_DB = 1.5;

/** Bits in one DVB-S2 normal FECFRAME */
export const FECFRAME_BITS = 64_800;

export type Dvbs2Family = 'QPSK' | '8PSK' | '16APSK' | '32APSK';

/**
 * EN 302 307-1 Table 13: ideal Es/N0 (dB) for QEF operation, AWGN, normal FECFRAME, no pilots. The values live in
 * rftk (checked against V1.4.1; they equal V1.2.1).
 */
export const DVB_S2_TABLE_13: Readonly<Record<Dvbs2Family, Readonly<Record<string, number>>>> = DVB_S2_QEF_ES_N0_DB;

/** How a MODCOD's threshold was obtained */
export type ModcodSource = 'table' | 'interpolated' | 'extrapolated';

export interface Modcod {
  /** Display name, e.g. "QPSK 3/4" (the engine's labels) */
  readonly name: string;
  /** The DVB-S2 family the threshold comes from */
  readonly family: Dvbs2Family;
  readonly modulation: ModulationType;
  readonly fec: FECType;
  readonly codeRate: number;
  readonly bitsPerSymbol: number;
  /** Ideal QEF Es/N0, dB (Table 13, or derived from it) */
  readonly idealEsN0Db: number;
  /** Practical lock threshold: ideal + implementation loss, dB */
  readonly thresholdEsN0Db: number;
  readonly source: ModcodSource;
}

const BITS_PER_SYMBOL: Partial<Record<ModulationType, number>> = { BPSK: 1, QPSK: 2, '8QAM': 3, '16QAM': 4 };
const FAMILY_OF: Partial<Record<ModulationType, Dvbs2Family>> = { BPSK: 'QPSK', QPSK: 'QPSK', '8QAM': '8PSK', '16QAM': '16APSK' };

function parseRate(rate: string): number {
  return codeRateValue(rate as Dvbs2CodeRate);
}

/** Ideal Es/N0 for a code rate in a family: the table entry, or linear in code rate between/beyond the nearest two. */
function idealEsN0For(family: Dvbs2Family, codeRate: number, fecLabel: string): { esN0: number; source: ModcodSource } {
  const table = DVB_S2_TABLE_13[family];
  if (table[fecLabel] !== undefined) {
    return { esN0: dvbS2QefEsN0Db({ family, codeRate: fecLabel as Dvbs2CodeRate }), source: 'table' };
  }
  const points = Object.entries(table)
    .map(([r, v]) => ({ r: parseRate(r), v }))
    .sort((a, b) => a.r - b.r);
  let lo = points[0];
  let hi = points[1];
  let source: ModcodSource = 'extrapolated';
  if (codeRate > points[points.length - 1].r) {
    lo = points[points.length - 2];
    hi = points[points.length - 1];
  } else if (codeRate >= points[0].r) {
    for (let i = 0; i < points.length - 1; i++) {
      if (codeRate >= points[i].r && codeRate <= points[i + 1].r) {
        lo = points[i];
        hi = points[i + 1];
        source = 'interpolated';
        break;
      }
    }
  }
  const esN0 = lo.v + ((codeRate - lo.r) / (hi.r - lo.r)) * (hi.v - lo.v);
  return { esN0, source };
}

const cache_ = new Map<string, Modcod | null>();

/**
 * The MODCOD for a modem's (or carrier's) modulation and FEC labels, or null
 * for a label pair no demodulator locks to (CW, 'null', unknown).
 */
export function modcodFor(modulation: ModulationType | string, fec: FECType | string): Modcod | null {
  const key = `${modulation}|${fec}`;
  const hit = cache_.get(key);
  if (hit !== undefined) return hit;

  const family = FAMILY_OF[modulation as ModulationType];
  const bits = BITS_PER_SYMBOL[modulation as ModulationType];
  let result: Modcod | null = null;
  if (family && bits && /^\d+\/\d+$/u.test(String(fec))) {
    const codeRate = parseRate(String(fec));
    const { esN0, source } = idealEsN0For(family, codeRate, String(fec));
    // BPSK: one bit per symbol at the QPSK code's Eb/N0, so 3.01 dB less Es/N0
    const idealEsN0Db = modulation === 'BPSK' ? esN0 + powerRatioToDb(0.5) : esN0;
    result = {
      name: `${modulation} ${fec}`,
      family,
      modulation: modulation as ModulationType,
      fec: fec as FECType,
      codeRate,
      bitsPerSymbol: bits,
      idealEsN0Db,
      thresholdEsN0Db: idealEsN0Db + IMPLEMENTATION_LOSS_DB,
      source,
    };
  }
  cache_.set(key, result);
  return result;
}

/** Symbol rate (Hz) of a carrier occupying `occupiedBandwidthHz` with the DVB-S2 roll-off. */
export function symbolRateHz(occupiedBandwidthHz: number, rollOff = DVB_S2_ROLL_OFF): number {
  if (!(occupiedBandwidthHz > 0)) return 0;
  return symbolRateFromOccupiedBandwidthHz({ occupiedBandwidthHz, rollOff });
}

/** Es/N0 (dB) from C/N (dB) measured in `noiseBandwidthHz`, for a carrier at `symbolRate`. */
export function esN0FromCnDb(cnDb: number, noiseBandwidthHz: number, symbolRate: number): number {
  return esN0DbFromCnDb({ cnDb, noiseBandwidthHz, symbolRateHz: symbolRate });
}

/** Required C/N (dB) in `noiseBandwidthHz` for a MODCOD's lock threshold. Content quotes this figure. */
export function requiredCnDb(modcod: Modcod, noiseBandwidthHz: number, symbolRate: number): number {
  return rftkRequiredCnDb({ requiredEsN0Db: modcod.thresholdEsN0Db, noiseBandwidthHz, symbolRateHz: symbolRate });
}

/**
 * Uncoded (pre-FEC) bit-error rate at a given Es/N0 (dB), Gray coding, AWGN, from the rftk error-rate functions:
 * BPSK Q(sqrt(2 Es/N0)) (Es = Eb); QPSK Q(sqrt(Es/N0)) per bit; 8QAM label as 8PSK, SER / 3; 16QAM label as
 * square 16QAM, SER / 4. SignalRange clamps the result to [1e-15, 0.5] (DEV-MODEM-06).
 */
export function uncodedBer(esN0Db: number, modulation: ModulationType | string): number {
  let ber: number;
  switch (modulation) {
    case 'BPSK':
      ber = bpskBitErrorRate({ ebN0Db: esN0Db });
      break;
    case '8QAM':
      ber = mpskBitErrorRateApprox({ esN0Db, m: 8 });
      break;
    case '16QAM':
      ber = squareQamBitErrorRateApprox({ esN0Db, m: 16 });
      break;
    default:
      ber = qpskBitErrorRate({ esN0Db });
      break;
  }
  return Math.max(1e-15, Math.min(0.5, ber));
}

/**
 * The coded waterfall: log10(PER) against Es/N0 relative to the practical
 * threshold (dB). PER 1e-7 (QEF) at the threshold, 1e-1 about 0.6 dB below it,
 * every frame lost 1.2 dB below it; above the threshold the curve keeps
 * falling so a strong carrier decodes with no residual errors at all.
 */
export const CODED_PER_CURVE: ReadonlyArray<{ marginDb: number; log10Per: number }> = [
  { marginDb: -1.2, log10Per: 0 },
  { marginDb: -0.9, log10Per: -0.3 },
  { marginDb: -0.6, log10Per: -1 },
  { marginDb: -0.4, log10Per: -2 },
  { marginDb: -0.2, log10Per: -4 },
  { marginDb: 0, log10Per: -7 },
  { marginDb: 0.5, log10Per: -12 },
  { marginDb: 1.5, log10Per: -20 },
  { marginDb: 3, log10Per: -30 },
];

/** Packet (FECFRAME) error rate at `esN0Db` for a MODCOD, by interpolating the waterfall in log10(PER). */
export function codedPer(esN0Db: number, modcod: Modcod): number {
  const margin = esN0Db - modcod.thresholdEsN0Db;
  const curve = CODED_PER_CURVE;
  if (!Number.isFinite(margin) || margin <= curve[0].marginDb) return 1;
  const last = curve[curve.length - 1];
  if (margin >= last.marginDb) return 10 ** last.log10Per;
  for (let i = 0; i < curve.length - 1; i++) {
    const a = curve[i];
    const b = curve[i + 1];
    if (margin <= b.marginDb) {
      const f = (margin - a.marginDb) / (b.marginDb - a.marginDb);
      return 10 ** (a.log10Per + f * (b.log10Per - a.log10Per));
    }
  }
  return 10 ** last.log10Per;
}

/**
 * Post-decoder bit-error rate: a frame the decoder fails comes out with about
 * the channel's raw errors, a decoded frame with none, so BER = PER x pre-FEC BER.
 */
export function decodedBer(esN0Db: number, modcod: Modcod): number {
  return codedPer(esN0Db, modcod) * uncodedBer(esN0Db, modcod.modulation);
}

/** Information bit rate (bit/s) of a carrier: Rs x bits/symbol x code rate. */
export function informationRateBps(symbolRate: number, modcod: Modcod): number {
  return rftkInformationRateBps({ symbolRateHz: symbolRate, bitsPerSymbol: modcod.bitsPerSymbol, codeRate: modcod.codeRate });
}

/** DVB-S2 normal PLFRAMEs per second at a symbol rate (EN 302 307-1 Table 11: header included, no pilots). */
export function framesPerSecond(symbolRate: number, modcod: Modcod): number {
  // rftk needs a positive symbol rate and a DVB-S2 family's own bits per symbol: a zero, negative or NaN rate, and BPSK
  // (1 bit on the QPSK family, not a DVB-S2 constellation), keep the plain coded-bits quotient
  if (!(symbolRate > 0) || modcod.modulation === 'BPSK') return (symbolRate * modcod.bitsPerSymbol) / FECFRAME_BITS;
  return dvbS2PlFrameRateHz({ symbolRateHz: symbolRate, family: modcod.family, frame: 'normal', pilots: false });
}

/** Shortest and longest demodulator acquisition, s */
const ACQUISITION_MIN_S = 0.5;
const ACQUISITION_MAX_S = 10;

/**
 * Time a demodulator needs to acquire a carrier, s: carrier and timing
 * recovery scale with symbols, so 0.5 s + 2e6 symbols' worth, clamped to
 * 0.5-10 s, spread +/-20 % by `uniform` (a seeded draw in [0, 1)).
 * 30 Msps: ~0.6 s; 1 Msps: ~2.5 s; 100 ksps and slower: 10 s.
 */
export function acquisitionTimeS(symbolRate: number, uniform: number): number {
  const base = symbolRate > 0 ? ACQUISITION_MIN_S + 2e6 / symbolRate : ACQUISITION_MAX_S;
  return Math.min(ACQUISITION_MAX_S, Math.max(ACQUISITION_MIN_S, base)) * (0.8 + 0.4 * uniform);
}

/**
 * Integral of a raised-cosine response |H(f)|^2 (unit peak, noise bandwidth Rs) between two frequencies measured
 * from the carrier centre, in Hz. An RRC matched filter has this power response, so an interferer with a flat PSD S
 * over [lo, hi] passes S x this; over the whole band it is Rs (rftk closed form). A reversed span reads 0.
 */
export function raisedCosineIntegralHz(loHz: number, hiHz: number, symbolRate: number, rollOff = DVB_S2_ROLL_OFF): number {
  if (hiHz <= loHz) return 0;
  return raisedCosinePowerIntegralHz({ lowOffsetHz: loHz, highOffsetHz: hiHz, symbolRateHz: symbolRate, rollOff });
}
