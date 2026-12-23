// The converter model lives in klgs (DEV-MODEM-07). This gives its readings the names the receiver pages use.
import { dB, dBFS, dBm } from '@app/types';
import { type AdcReading, type AdcStatus, quantizationSnrLinear as klgsQuantizationSnr, adcStatusForLevel as klgsStatusForLevel, readAdc } from '@klgs/equipment';
import { ADCConfig, DEFAULT_ADC_CONFIG, toKlgsAdcConfig } from './adc-constants';

export { clippingSdrLinear } from '@klgs/equipment';

/** Where the signal level sits relative to the sweet spot */
export type ADCStatus = AdcStatus;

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

export function adcDegradationFrom(reading: AdcReading): ADCDegradationResult {
  return {
    inputLevel_dBFS: reading.levelDbfs as dBFS,
    totalPenalty_dB: reading.penaltyDb as dB,
    clipPenalty_dB: reading.clipPenaltyDb as dB,
    quantizationPenalty_dB: reading.quantizationPenaltyDb as dB,
    quantizationSnr_dB: reading.quantizationSnrDb as dB,
    clipSdr_dB: reading.clipSdrDb as dB,
    status: reading.status,
  };
}

/** Carrier-to-quantization-noise ratio (linear) in the carrier's symbol-rate bandwidth */
export function quantizationSnrLinear(carrierLevel_dBFS: number, symbolRate_Hz: number, config: ADCConfig = DEFAULT_ADC_CONFIG): number {
  return klgsQuantizationSnr(carrierLevel_dBFS, symbolRate_Hz, toKlgsAdcConfig(config));
}

/** ADC impairments for a carrier inside a composite at the ADC input */
export function calculateADCDegradation(compositeLevel_dBm: dBm, carrier?: ADCCarrier, config: ADCConfig = DEFAULT_ADC_CONFIG): ADCDegradationResult {
  const klgsCarrier = carrier && { powerDbm: carrier.power_dBm, esN0Db: carrier.esN0_dB, symbolRateHz: carrier.symbolRate_Hz };
  return adcDegradationFrom(readAdc(compositeLevel_dBm, klgsCarrier, toKlgsAdcConfig(config)));
}

/** ADC status as one function of the composite level: the same dBFS always reads the same status (Phase 30 D8, nats-r5-s07-F1) */
export function adcStatusForLevel(level_dBFS: number, config: ADCConfig = DEFAULT_ADC_CONFIG): ADCStatus {
  return klgsStatusForLevel(level_dBFS, toKlgsAdcConfig(config));
}
