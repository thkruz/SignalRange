import { Rng } from '@app/simulation/rng';
import { batchingPaints, paintWhenReady } from '@app/testing/manual-clock';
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
  private pending_?: Parameters<SpectrumTrace['sweep']>[0];
  private samples_ = new Float64Array(0);
  private sampleIndex_ = 0;
  private readonly buffered_ = {
    next: () => this.samples_[this.sampleIndex_++],
    uniform: (): never => {
      throw new Error('Unexpected spectrum uniform draw');
    },
    gaussian: (): never => {
      throw new Error('Unexpected spectrum Gaussian draw');
    },
  };

  private readonly flush_ = (): void => {
    if (!this.pending_) return;
    this.sampleIndex_ = 0;
    this.trace_.sweep(this.pending_, this.buffered_);
    this.pending_ = undefined;
    if (this.sampleIndex_ !== this.samples_.length) throw new Error('Spectrum detector draw count changed');
  };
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
    this.flush_();
    return this.trace_.noiseDbm;
  }

  /** The mean power of the carriers alone, dBm (-Infinity where there is none) */
  get signalData(): Float32Array {
    this.flush_();
    return this.trace_.signalDbm;
  }

  /** What the screen shows, dBm */
  get combinedData(): Float32Array {
    this.flush_();
    return this.trace_.combinedDbm;
  }

  setFrequencyRange(minFreq: Hertz, maxFreq: Hertz): void {
    this.minFreq_ = minFreq;
    this.maxFreq_ = maxFreq;
  }

  /** Take one new trace. Call it once per update. */
  generateData(): void {
    const { state, lines, instrumentNoiseDbm, effectiveRbwHz, effectiveVbwHz } = this.specA_;
    const sweep: Parameters<SpectrumTrace['sweep']>[0] = {
      startHz: this.minFreq_,
      stopHz: this.maxFreq_,
      rbwHz: effectiveRbwHz,
      vbwHz: effectiveVbwHz,
      detector: state.detector ?? 'sample',
      lines,
      instrumentNoiseDbm,
      lowestDbm: state.minAmplitude - KEPT_UNDER_SCREEN_DB,
    };
    const rng = Rng.stream('display:spectrum');
    // In a synchronous burst, screens only consume traces at their actual
    // acquisition cadence. Keep all display-noise draws in the same order,
    // including across instruments. Materialize on ANY read and before paint.
    // klgs sample detection takes one draw per video average per bin.
    const averages = Math.round(effectiveRbwHz / effectiveVbwHz);
    if (!batchingPaints() || sweep.detector !== 'sample' || !(averages >= 1 && averages <= 10)) {
      this.pending_ = undefined;
      this.trace_.sweep(sweep, rng);
      return;
    }
    const count = this.trace_.points * averages;
    if (count !== this.samples_.length) this.samples_ = new Float64Array(count);
    for (let i = 0; i < count; i++) this.samples_[i] = rng.next();
    this.pending_ = sweep;
    paintWhenReady(this.flush_);
  }

  resize(width: number): void {
    if (width !== this.trace_.points) {
      this.pending_ = undefined;
      this.trace_ = new SpectrumTrace(width);
    }
  }
}
