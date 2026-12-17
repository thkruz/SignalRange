import { PHASE_NOISE_CORNER_HZ } from '@app/equipment/rf-front-end/lo-reference';
import { NotchFilterModuleCore } from '@app/equipment/rf-front-end/notch-filter-module/notch-filter-module-core';
import { Rng, RngStream } from '@app/simulation/rng';
import { Hertz } from '@app/types';
import { dbToPowerRatio, fieldRatioToDb, gaussianRbwRaisedCosineTraceDbm, phaseNoiseProfileLevelDbcHz, standardNormalCdf } from '@rftk';
import { RealTimeSpectrumAnalyzer } from './real-time-spectrum-analyzer';

/**
 * SpectrumDataProcessor - Centralized data generation for spectrum analysis
 *
 * This class separates data generation from rendering, ensuring that:
 * 1. Noise and signal data are generated once per update cycle
 * 2. The same data is shared by all renderers (spectral density, waterfall)
 * 3. Generated data can be synced across networked environments
 */
export class SpectrumDataProcessor {
  private readonly specA: RealTimeSpectrumAnalyzer;

  // Generated data arrays
  public noiseData: Float32Array;
  public signalData: Float32Array;
  public combinedData: Float32Array;

  // Current frequency range
  private minFreq: Hertz = 0 as Hertz;
  private maxFreq: Hertz = 0 as Hertz;
  private width: number;
  /** Display-noise stream; refreshed in generateData() */
  private rng_: RngStream = Rng.stream('display:spectrum');

  constructor(specA: RealTimeSpectrumAnalyzer, width: number) {
    this.specA = specA;
    this.width = width;

    // Initialize data arrays
    this.noiseData = new Float32Array(width);
    this.signalData = new Float32Array(width);
    this.combinedData = new Float32Array(width);
  }

  /**
   * Set the frequency range for data generation
   */
  setFrequencyRange(minFreq: Hertz, maxFreq: Hertz): void {
    this.minFreq = minFreq;
    this.maxFreq = maxFreq;
  }

  /**
   * Generate all spectrum data (noise + signals)
   * This should be called once per update cycle
   */
  generateData(): void {
    // Re-read each cycle: a scenario load re-seeds and replaces the stream
    this.rng_ = Rng.stream('display:spectrum');

    // Mean (expected) power per pixel, mW: signals through the RBW filter,
    // line noise and instrument noise, with any notch dip on the line
    this.computeMeanPower_();

    // Detector and video averaging over the log-detected noise
    this.detect_();
  }

  /** Per-pixel mean signal power (mW) */
  private signalMw_ = new Float64Array(0);
  /** Per-pixel mean line noise (mW) */
  private lineNoiseMw_ = new Float64Array(0);
  /** Instrument noise referred to the line (mW), flat */
  private instrumentNoiseMw_ = 0;

  /** Raised-cosine roll-off assumed for modulated carriers */
  private static readonly ROLL_OFF = 0.2;

  /** Cap on video averages per pixel (cost; beyond ~16 the trace is already smooth) */
  private static readonly MAX_VIDEO_AVERAGES = 16;

  /** Phase-noise skirts are drawn only for LOs at least this noisy, dBc/Hz (a locked LO's are far under any floor) */
  private static readonly SKIRT_MIN_DBC_HZ = -85;

  /**
   * Expected power in the RBW at each pixel (Phase 19.2):
   *
   * - every carrier is convolved with the Gaussian RBW filter (-3 dB width =
   *   RBW, peak-normalised so a CW reads its power); a modulated carrier's
   *   spectrum is a raised cosine (roll-off 0.2) read exactly through the
   *   filter by rftk's gaussianRbwRaisedCosineTraceDbm, one call per carrier;
   * - the line noise is flat at k·T·ENBW (with the chain gain), the
   *   instrument's own noise is added on top (both from the analyzer);
   * - an enabled notch dips the line (carriers and line noise) in its band.
   */
  private computeMeanPower_(): void {
    const width = this.width;
    if (this.signalMw_.length !== width) {
      this.signalMw_ = new Float64Array(width);
      this.lineNoiseMw_ = new Float64Array(width);
    }
    this.signalMw_.fill(0);

    const totalMw = dbToPowerRatio(this.specA.state.noiseFloorNoGain);
    const lineMw = Number.isFinite(this.specA.lineNoiseDbm) ? dbToPowerRatio(this.specA.lineNoiseDbm) : 0;
    this.instrumentNoiseMw_ = Math.max(0, totalMw - lineMw);
    this.lineNoiseMw_.fill(lineMw);

    const span = this.maxFreq - this.minFreq;
    if (!(span > 0)) {
      return;
    }
    const hzPerPixel = span / width;
    const sigmaRbw = this.specA.effectiveRbwHz / (2 * Math.sqrt(2 * Math.LN2));
    // A notch's slice is drawn by applyNotch_, so a notched carrier is drawn
    // at its power before the notch and dipped there (Phase 19.6)
    const notchInView = this.specA.isNotchInView;

    for (const signal of this.specA.inputSignals) {
      const powerDbm = signal.power + (notchInView ? (signal.notchLossDb ?? 0) : 0);
      // A NaN level is skipped below, as before (rftk throws on it)
      const powerMw = Number.isNaN(powerDbm) ? 0 : dbToPowerRatio(powerDbm);
      if (!(powerMw > 0)) {
        continue;
      }
      // A CW carrier (beacon) is a line: its width is its short-term
      // stability, Hz, far under any RBW, so the filter's own shape is drawn
      const occupied = (signal.modulation as string) === 'CW' ? 0 : Math.max(0, signal.bandwidth);
      const symbolRate = occupied / (1 + SpectrumDataProcessor.ROLL_OFF);
      const sigmaShape = (SpectrumDataProcessor.ROLL_OFF * symbolRate) / 2.56;
      const sigma = Math.sqrt(sigmaRbw ** 2 + sigmaShape ** 2);
      const reach = symbolRate / 2 + 5 * sigma;
      const startX = Math.max(0, Math.floor((signal.frequency - reach - this.minFreq) / hzPerPixel));
      const endX = Math.min(width - 1, Math.ceil((signal.frequency + reach - this.minFreq) / hzPerPixel));

      if (endX >= startX) {
        this.addCarrierTrace_(powerDbm, powerMw, signal.frequency, symbolRate, sigmaRbw, sigma, startX, endX, hzPerPixel);
      }

      this.addPhaseNoiseSkirts_(signal.phaseNoiseDbcHz, powerMw, signal.frequency, occupied / 2, hzPerPixel);
    }

    if (notchInView) {
      this.applyNotch_(hzPerPixel);
    }
  }

  /**
   * Adds one carrier's expected RBW reading to pixels startX..endX.
   *
   * A modulated carrier (symbol rate > 0, finite inputs) is one rftk trace call
   * over its pixel range: the exact raised cosine (roll-off 0.2) through the
   * Gaussian RBW. A CW line (symbol rate 0, the filter's own shape), and any
   * carrier with a non-finite frequency, symbol rate or RBW (rftk's domain
   * needs all positive and finite), keep the local per-pixel closed form.
   */
  private addCarrierTrace_(
    powerDbm: number,
    powerMw: number,
    centreHz: number,
    symbolRate: number,
    sigmaRbw: number,
    sigma: number,
    startX: number,
    endX: number,
    hzPerPixel: number
  ): void {
    const rbwHz = this.specA.effectiveRbwHz;
    const startF = this.minFreq + (startX + 0.5) * hzPerPixel;
    const inDomain =
      symbolRate > 0 && Number.isFinite(symbolRate) && rbwHz > 0 && Number.isFinite(rbwHz) && Number.isFinite(powerDbm) && Number.isFinite(centreHz) && Number.isFinite(startF);
    if (!inDomain) {
      for (let x = startX; x <= endX; x++) {
        const f = this.minFreq + (x + 0.5) * hzPerPixel;
        this.signalMw_[x] += SpectrumDataProcessor.rbwResponse(powerMw, centreHz, symbolRate, sigmaRbw, sigma, f);
      }
      return;
    }
    // Pixels lie within symbolRate/2 + 5 sigma of the carrier, far inside rftk's 1e7-sigma tail limit
    const trace = gaussianRbwRaisedCosineTraceDbm({
      signalPowerDbm: powerDbm,
      symbolRateHz: symbolRate,
      rollOff: SpectrumDataProcessor.ROLL_OFF,
      rbwHz,
      startOffsetHz: startF - centreHz,
      stepHz: hzPerPixel,
      count: endX - startX + 1,
    });
    for (let i = 0; i < trace.length; i++) {
      this.signalMw_[startX + i] += dbToPowerRatio(trace[i]);
    }
  }

  /**
   * LO phase noise spreads a carrier into skirts (Phase 19.6): L(Δf) below
   * the carrier, flat to the 10 kHz corner then falling 20 dB/decade, Δf from
   * the occupied band's edge, read in the RBW's noise bandwidth. Drawn only
   * for a noisy (unlocked) LO; a locked one's skirts sit far under the floor.
   */
  private addPhaseNoiseSkirts_(plateauDbcHz: number | undefined, powerMw: number, centreHz: number, halfBandwidthHz: number, hzPerPixel: number): void {
    if (plateauDbcHz === undefined || plateauDbcHz < SpectrumDataProcessor.SKIRT_MIN_DBC_HZ) {
      return;
    }
    const l0 = Number.isNaN(plateauDbcHz) ? Number.NaN : dbToPowerRatio(plateauDbcHz);
    const enbw = this.specA.noiseBandwidthHz;
    // Plateau L0 to the corner (game model, DEV-RF-08), then -20 dB/decade out to the farthest offset in view
    const farHz = Math.max(Math.abs(this.minFreq - centreHz), Math.abs(this.maxFreq - centreHz)) - halfBandwidthHz;
    const profile =
      Number.isFinite(plateauDbcHz) && farHz > PHASE_NOISE_CORNER_HZ
        ? [
            { offsetHz: PHASE_NOISE_CORNER_HZ, levelDbcHz: plateauDbcHz },
            { offsetHz: farHz, levelDbcHz: plateauDbcHz - fieldRatioToDb(farHz / PHASE_NOISE_CORNER_HZ) },
          ]
        : null;
    for (let x = 0; x < this.width; x++) {
      const f = this.minFreq + (x + 0.5) * hzPerPixel;
      const offset = Math.abs(f - centreHz) - halfBandwidthHz;
      if (offset <= 0) {
        continue;
      }
      let l = l0;
      if (offset > PHASE_NOISE_CORNER_HZ) {
        l = profile ? dbToPowerRatio(phaseNoiseProfileLevelDbcHz({ points: profile, offsetHz: Math.min(offset, farHz) })) : l0 * (PHASE_NOISE_CORNER_HZ / offset) ** 2;
      }
      this.signalMw_[x] += powerMw * l * enbw;
    }
  }

  /**
   * Power read in a Gaussian RBW filter (peak 1, -3 dB width = RBW) centred at
   * `f` from a carrier of total power `powerMw`: its symbol-rate rectangle
   * convolved with the filter and the roll-off smoothing (combined sigma).
   */
  static rbwResponse(powerMw: number, centre: number, symbolRate: number, sigmaRbw: number, sigma: number, f: number): number {
    const d = f - centre;
    if (symbolRate < sigma * 0.05) {
      // A line well inside the filter: the filter's own shape (a rectangle
      // under 5 % of sigma widens it by < 0.02 %)
      return powerMw * (sigmaRbw / sigma) * Math.exp(-(d * d) / (2 * sigma * sigma));
    }
    const half = symbolRate / 2;
    const fraction = standardNormalCdf((d + half) / sigma) - standardNormalCdf((d - half) / sigma);

    return (powerMw / symbolRate) * sigmaRbw * Math.sqrt(2 * Math.PI) * fraction;
  }

  /**
   * Enabled notches dip the line (carriers and line noise) with the same
   * stop-band response the notch module integrates over each carrier.
   */
  private applyNotch_(hzPerPixel: number): void {
    const notchFilterState = this.specA.rfFrontEnd_.notchFilterModule?.state;
    if (!notchFilterState?.isPowered) return;
    const active = notchFilterState.notches.filter((notch) => notch.enabled);
    if (active.length === 0) return;

    const response = NotchFilterModuleCore.response(active);
    for (let x = 0; x < this.width; x++) {
      const f = this.minFreq + (x + 0.5) * hzPerPixel;
      const factor = response(f);
      this.signalMw_[x] *= factor;
      this.lineNoiseMw_[x] *= factor;
    }
  }

  /**
   * Detection (Phase 19.2). Noise through a log detector is Rayleigh: its
   * power reading is exponential, which in dB has a 5.57 dB standard deviation
   * (rftk LOG_DETECTED_NOISE_STD_DB) and reads 2.51 dB under the true power
   * (rftk LOG_DETECTED_NOISE_BIAS_DB = -2.5068). Video filtering (VBW below RBW)
   * averages N = RBW / VBW such readings in the log domain; the average
   * detector averages power instead (no bias). A pixel spans
   * M = (span / width) / RBW independent bins: the sample detector shows one,
   * the peak detector the largest. Carriers add their mean power under the
   * noise before detection, so signal and noise combine as powers.
   */
  private detect_(): void {
    const state = this.specA.state;
    const detector = state.detector ?? 'sample';
    const rbw = this.specA.effectiveRbwHz;
    const span = this.maxFreq - this.minFreq;
    const binsPerPixel = Math.max(1, span / this.width / rbw);
    const videoAverages = Math.max(1, Math.min(SpectrumDataProcessor.MAX_VIDEO_AVERAGES, Math.round(rbw / this.specA.effectiveVbwHz)));
    const minDb = state.minAmplitude - 40;

    for (let x = 0; x < this.width; x++) {
      const signalMw = this.signalMw_[x] ?? 0;
      const noiseMw = (this.lineNoiseMw_[x] ?? 0) + this.instrumentNoiseMw_;

      let combined = 0;
      let noiseOnly = 0;
      if (detector === 'average') {
        // Power average over every bin and video sample: unbiased, narrow
        let sum = 0;
        for (let i = 0; i < videoAverages; i++) {
          sum += this.gammaMean_(binsPerPixel);
        }
        const y = sum / videoAverages;
        combined = 10 * Math.log10(signalMw + noiseMw * y);
        noiseOnly = 10 * Math.log10(noiseMw * y);
      } else {
        for (let i = 0; i < videoAverages; i++) {
          const y = detector === 'peak' ? this.exponentialMax_(binsPerPixel) : this.exponential_();
          combined += 10 * Math.log10(signalMw + noiseMw * y);
          noiseOnly += 10 * Math.log10(noiseMw * y);
        }
        combined /= videoAverages;
        noiseOnly /= videoAverages;
      }

      this.combinedData[x] = Number.isFinite(combined) ? Math.max(minDb, combined) : minDb;
      this.noiseData[x] = Number.isFinite(noiseOnly) ? Math.max(minDb, noiseOnly) : minDb;
      this.signalData[x] = signalMw > 0 ? 10 * Math.log10(signalMw) : state.minAmplitude;
    }
  }

  /** Exponential(1) draw: one bin's noise power relative to its mean */
  private exponential_(): number {
    return -Math.log(1 - this.rng_.next() * 0.999999);
  }

  /** Largest of `m` exponential(1) draws (inverse CDF; m may be fractional) */
  private exponentialMax_(m: number): number {
    const u = this.rng_.next() * 0.999999;

    return -Math.log(1 - u ** (1 / m));
  }

  /** Mean of `m` exponential(1) draws, approximated as normal with sigma 1/sqrt(m) */
  private gammaMean_(m: number): number {
    return Math.max(0.01, 1 + this.gaussianRandom_(0, 1 / Math.sqrt(m)));
  }

  /**
   * Generate Gaussian-distributed random number using Box-Muller transform
   */
  private gaussianRandom_(mean: number, stdDev: number): number {
    const u1 = Math.max(1e-12, this.rng_.next());
    const u2 = this.rng_.next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * stdDev;
  }

  /**
   * Resize the data arrays when canvas size changes
   */
  resize(newWidth: number): void {
    if (newWidth !== this.width) {
      this.width = newWidth;
      this.noiseData = new Float32Array(newWidth);
      this.signalData = new Float32Array(newWidth);
      this.combinedData = new Float32Array(newWidth);
    }
  }
}
