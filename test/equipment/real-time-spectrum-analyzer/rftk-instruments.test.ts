/**
 * Spectrum-analyzer statistics against the rftk instrument functions (phase 51 integration): the displayed noise of
 * the log detector sits LOG_DETECTED_NOISE_BIAS_DB under the true power, and the peak detector reads the exact mean
 * of the log of the largest of M bins. Expected values come from rftk's closed forms, not from SignalRange's draws.
 */
import { detectorNoiseBiasDb, LOG_DETECTED_NOISE_BIAS_DB, LOG_DETECTED_NOISE_STD_DB } from '@rftk';
import { vi } from 'vitest';
import { SpectrumDataProcessor } from '../../../src/equipment/real-time-spectrum-analyzer/spectrum-data-processor';
import { Hertz } from '../../../src/types';

Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: vi.fn().mockResolvedValue(undefined) });

const WIDTH = 6000;
const TRUE_NOISE_DBM = -100;

function noiseTrace(detector: 'sample' | 'peak' | 'average', binsPerPixel: number): Float32Array {
  const rbw = 1e6;
  const specA = {
    state: { noiseFloorNoGain: TRUE_NOISE_DBM, minAmplitude: -160, maxAmplitude: -40, isSkipLnaGainDuringDraw: true, detector },
    inputSignals: [],
    rfFrontEnd_: { couplerModule: { signalPathManager: { getTotalRxGain: () => 0 } }, notchFilterModule: { state: { isPowered: false, notches: [] } } },
    effectiveRbwHz: rbw,
    effectiveVbwHz: rbw, // no video averaging
    lineNoiseDbm: TRUE_NOISE_DBM,
  };
  const processor = new SpectrumDataProcessor(specA as never, WIDTH);
  processor.setFrequencyRange(0 as Hertz, (WIDTH * rbw * binsPerPixel) as Hertz);
  processor.generateData();
  return processor.noiseData;
}

const mean = (a: Float32Array): number => a.reduce((s, v) => s + v, 0) / a.length;
const std = (a: Float32Array): number => Math.sqrt(a.reduce((s, v) => s + (v - mean(a)) ** 2, 0) / (a.length - 1));

describe('log-detected noise', () => {
  it('the sample detector reads LOG_DETECTED_NOISE_BIAS_DB under the true power, scattered by LOG_DETECTED_NOISE_STD_DB', () => {
    const trace = noiseTrace('sample', 1);
    // standard error of the mean over 6000 independent pixels: 5.57 / sqrt(6000) = 0.072 dB; 0.3 dB is 4 sigma
    expect(mean(trace)).toBeCloseTo(TRUE_NOISE_DBM + LOG_DETECTED_NOISE_BIAS_DB, 0);
    expect(Math.abs(mean(trace) - (TRUE_NOISE_DBM + LOG_DETECTED_NOISE_BIAS_DB))).toBeLessThan(0.3);
    expect(Math.abs(std(trace) - LOG_DETECTED_NOISE_STD_DB)).toBeLessThan(0.3);
  });

  it('the peak detector over 10 bins reads the exact mean log-maximum from rftk', () => {
    const trace = noiseTrace('peak', 10);
    const expected = TRUE_NOISE_DBM + detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 10 });
    expect(Math.abs(mean(trace) - expected)).toBeLessThan(0.3);
  });
});
