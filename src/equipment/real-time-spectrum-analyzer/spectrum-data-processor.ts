import { Rng } from '@app/simulation/rng';
import { Hertz } from '@app/types';
import { SpectrumTrace } from '@klgs/equipment';
import type { RealTimeSpectrumAnalyzer } from './real-time-spectrum-analyzer';

/** How far under the bottom of the screen the trace is still kept, dB */
const KEPT_UNDER_SCREEN_DB = 40;

/**
 * The trace shared by every screen of one analyzer (spectral density, waterfall). klgs computes it; this class
 * passes the analyzer's settings on, once per update.
 */
export class SpectrumDataProcessor {
  private trace_: SpectrumTrace;
  private minFreq_: Hertz = 0 as Hertz;
  private maxFreq_: Hertz = 0 as Hertz;

  constructor(
    private readonly specA_: RealTimeSpectrumAnalyzer,
    width: number
  ) {
    this.trace_ = new SpectrumTrace(width);
  }

  /** The noise alone, dBm */
  get noiseData(): Float32Array {
    return this.trace_.noiseDbm;
  }

  /** The mean power of the carriers alone, dBm (-Infinity where there is none) */
  get signalData(): Float32Array {
    return this.trace_.signalDbm;
  }

  /** What the screen shows, dBm */
  get combinedData(): Float32Array {
    return this.trace_.combinedDbm;
  }

  setFrequencyRange(minFreq: Hertz, maxFreq: Hertz): void {
    this.minFreq_ = minFreq;
    this.maxFreq_ = maxFreq;
  }

  /** Take one new trace. Call it once per update. */
  generateData(): void {
    const { state, lines, instrumentNoiseDbm, effectiveRbwHz, effectiveVbwHz } = this.specA_;
    this.trace_.sweep(
      {
        startHz: this.minFreq_,
        stopHz: this.maxFreq_,
        rbwHz: effectiveRbwHz,
        vbwHz: effectiveVbwHz,
        detector: state.detector ?? 'sample',
        lines,
        instrumentNoiseDbm,
        lowestDbm: state.minAmplitude - KEPT_UNDER_SCREEN_DB,
      },
      // Read each time: a scenario load re-seeds and replaces the stream
      Rng.stream('display:spectrum')
    );
  }

  resize(width: number): void {
    if (width !== this.trace_.points) this.trace_ = new SpectrumTrace(width);
  }
}
