import { dB, dBFS, dBm } from '@app/types';
import { adcClippingSdrLinear, adcQuantizationSnrInBandDb, dbToPowerRatio, esN0PenaltyDb, powerRatioToDb } from '@rftk';
import { ADCConfig, DEFAULT_ADC_CONFIG, dBmToDbfs } from './adc-constants';

/**
 * ADC status indicating where the signal level falls relative to the sweet spot.
 */
export type ADCStatus = 'optimal' | 'clipping' | 'low-level' | 'severe-clipping' | 'severe-low';

/**
 * Result of ADC degradation calculation.
 */
export interface ADCDegradationResult {
  /** Composite input level in dBFS relative to ADC full scale */
  inputLevel_dBFS: dBFS;
  /** Total Es/N0 penalty from ADC impairments in dB */
  totalPenalty_dB: dB;
  /** Penalty from clipping distortion */
  clipPenalty_dB: dB;
  /** Penalty from quantization noise */
  quantizationPenalty_dB: dB;
  /** Carrier to quantization noise in the carrier's symbol-rate bandwidth, dB */
  quantizationSnr_dB: dB;
  /** Signal to clipping distortion of the composite, dB */
  clipSdr_dB: dB;
  /** Descriptive status for UI display */
  status: ADCStatus;
}

/** The carrier the modem demodulates, for the in-band share of quantization noise. */
export interface ADCCarrier {
  /** Carrier power at the ADC (dBm, same reference as the composite) */
  power_dBm: number;
  /** Es/N0 of the carrier before the ADC, dB */
  esN0_dB: number;
  /** Symbol rate, Hz */
  symbolRate_Hz: number;
}

/** Penalty (dB) at which a status turns amber, and red */
const PENALTY_WARN_DB = 0.5;
const PENALTY_SEVERE_DB = 3;

/**
 * Signal-to-distortion ratio (linear) of a zero-mean Gaussian composite at
 * `level_dBFS` hard-clipped at full scale (Bussgang: y = a x + d with
 * a = erf(g / sqrt 2), g = clip level / RMS). 0 dBFS is a full-scale sine, so
 * g^2 = 2 / 10^(level / 10).
 */
export function clippingSdrLinear(level_dBFS: number): number {
  return adcClippingSdrLinear({ compositeLevelDbfs: level_dBFS });
}

/**
 * Carrier-to-quantization-noise ratio (linear) in the carrier's symbol-rate
 * bandwidth: quantization noise is 6.0206 N + 1.7609 dB (rftk, exact) below a full-scale sine,
 * white over fs/2.
 */
export function quantizationSnrLinear(carrierLevel_dBFS: number, symbolRate_Hz: number, config: ADCConfig = DEFAULT_ADC_CONFIG): number {
  if (!(symbolRate_Hz > 0)) return Number.POSITIVE_INFINITY;
  // rftk throws when Rs > fs / 2; SignalRange keeps the whole-band share (clamp to 1, DEV-MODEM-07)
  const inBandRate = Math.min(symbolRate_Hz, config.sampleRate_Hz / 2);
  return dbToPowerRatio(adcQuantizationSnrInBandDb({ carrierLevelDbfs: carrierLevel_dBFS, bits: config.enob, symbolRateHz: inBandRate, sampleRateHz: config.sampleRate_Hz }));
}

const toDb = (x: number): number => (Number.isFinite(x) ? powerRatioToDb(x) : Number.POSITIVE_INFINITY);

/**
 * Es/N0 the carrier loses to independent distortion terms (linear SNRs), dB, never negative.
 * rftk combines the terms in dB and throws on a non-finite Es/N0 or a zero/NaN term; the
 * linear fallback keeps the result the same for those inputs.
 */
function penaltyDb(esN0Db: number, ...distortionSnr: number[]): number {
  const termsDb = distortionSnr.map(toDb);
  if (Number.isFinite(esN0Db) && distortionSnr.every((x) => !Number.isNaN(x)) && termsDb.every((d) => Number.isFinite(d) || d === Number.POSITIVE_INFINITY)) {
    return Math.max(0, esN0PenaltyDb({ esN0Db, distortionSnrDb: termsDb }));
  }
  const snr = Number.isNaN(esN0Db) ? Number.NaN : dbToPowerRatio(esN0Db);
  let inverse = 1 / snr;
  for (const x of distortionSnr) inverse += 1 / x;
  return Math.max(0, esN0Db - toDb(1 / inverse));
}

/**
 * ADC impairments for a carrier inside a composite at the ADC input. The
 * quantization noise and the clipping distortion add to the carrier's own
 * noise: 1/SNR_eff = 1/SNR + 1/SNR_q + 1/SDR. Each penalty is the Es/N0 the
 * carrier loses to that term alone.
 *
 * Without `carrier`, the carrier is taken as the whole composite at 15 dB Es/N0
 * and 30 Msps (a typical C-band carrier), for level-only readouts.
 *
 * @param compositeLevel_dBm - RMS composite power at the ADC input (AGC output)
 */
export function calculateADCDegradation(compositeLevel_dBm: dBm, carrier?: ADCCarrier, config: ADCConfig = DEFAULT_ADC_CONFIG): ADCDegradationResult {
  const level_dBFS = dBmToDbfs(compositeLevel_dBm, config);
  const carrierPower = carrier?.power_dBm ?? compositeLevel_dBm;
  const esN0Db = carrier?.esN0_dB ?? 15;
  const symbolRate = carrier?.symbolRate_Hz ?? 30e6;

  const carrierLevel_dBFS = level_dBFS + (carrierPower - compositeLevel_dBm);
  const snrq = quantizationSnrLinear(carrierLevel_dBFS, symbolRate, config);
  const sdr = clippingSdrLinear(level_dBFS);

  const quantizationPenalty = penaltyDb(esN0Db, snrq) as dB;
  const clipPenalty = penaltyDb(esN0Db, sdr) as dB;
  const totalPenalty = penaltyDb(esN0Db, snrq, sdr) as dB;

  return {
    inputLevel_dBFS: level_dBFS,
    totalPenalty_dB: totalPenalty,
    clipPenalty_dB: clipPenalty,
    quantizationPenalty_dB: quantizationPenalty,
    quantizationSnr_dB: toDb(snrq) as dB,
    clipSdr_dB: toDb(sdr) as dB,
    status: adcStatusForLevel(level_dBFS, config),
  };
}

/** The reference carrier the ADC status is graded against: the whole composite at 15 dB Es/N0, 30 Msps */
const STATUS_REFERENCE_ESN0_DB = 15;
const STATUS_REFERENCE_SYMBOL_RATE_HZ = 30e6;

/**
 * ADC status as one function of the composite level (Phase 30 D8,
 * nats-r5-s07-F1): the same dBFS always reads the same status. The penalties
 * a reference carrier (the composite at 15 dB Es/N0, 30 Msps) would take at
 * that level grade it, so the status says where the drive sits against full
 * scale, not how clean the carrier happens to be. A very clean carrier (a BUC
 * test loop at 40 dB Es/N0) still shows its real ADC penalties in the penalty
 * readouts, but -8 dBFS reads OPTIMAL there as on the live downlink.
 */
export function adcStatusForLevel(level_dBFS: number, config: ADCConfig = DEFAULT_ADC_CONFIG): ADCStatus {
  const snrq = quantizationSnrLinear(level_dBFS, STATUS_REFERENCE_SYMBOL_RATE_HZ, config);
  const sdr = clippingSdrLinear(level_dBFS);
  const clipPenalty = penaltyDb(STATUS_REFERENCE_ESN0_DB, sdr);
  const quantizationPenalty = penaltyDb(STATUS_REFERENCE_ESN0_DB, snrq);

  if (clipPenalty >= PENALTY_SEVERE_DB) {
    return 'severe-clipping';
  }
  if (clipPenalty >= PENALTY_WARN_DB || level_dBFS > config.clipThreshold_dBFS) {
    return 'clipping';
  }
  if (quantizationPenalty >= PENALTY_SEVERE_DB) {
    return 'severe-low';
  }
  if (quantizationPenalty >= PENALTY_WARN_DB) {
    return 'low-level';
  }
  return 'optimal';
}
