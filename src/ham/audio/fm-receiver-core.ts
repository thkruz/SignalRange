/**
 * @file Real-time narrowband FM transmit/receive chain at complex baseband.
 *
 * Transmit side (done once per recording, see prepareFmModulation): speech ->
 * 300-3000 Hz band-pass -> 750 us pre-emphasis -> scaled so the largest peak
 * is the authored peak deviation. The result is an instantaneous-frequency
 * track in Hz.
 *
 * Receive side (per sample, FmReceiverCore.process): the track drives a
 * phase-continuous complex carrier at the tuning offset, white complex noise
 * is added at the set C/N0, a linear-phase complex IF filter (Kaiser-windowed
 * sinc on I and Q) narrows the signal BEFORE the polar discriminator, then
 * de-emphasis, a 300-3000 Hz audio band-pass, a power squelch and volume.
 *
 * Every live parameter change is smoothed (offset and level ramps, filter
 * crossfade) so it takes effect in under 100 ms without a click. The source
 * buffers are only read, never written.
 *
 * No DOM or Web Audio imports: this runs in vitest, node and an AudioWorklet.
 */
import { dbToLinearAmplitude, dbToLinearPower, linearPowerToDb } from '@app/utils/rftk-db';
import { Biquad, BUTTER4_Q, designLowpassFir, resample, runCascade } from './fm-dsp';
import { GaussianSource } from './gaussian-source';

export const FM_REFERENCE = { peakDeviationHz: 5000, audioLowHz: 300, audioHighHz: 3000, preEmphasisTauS: 750e-6 } as const;

/** Pole that keeps the pre-emphasis shelf bounded above the audio band. */
const EMPHASIS_POLE_TAU_S = 1 / (2 * Math.PI * 12000);

export interface FmModulationOptions {
  peakDeviationHz?: number;
  audioLowHz?: number;
  audioHighHz?: number;
  /** Apply 750 us pre-emphasis (the receiver applies matching de-emphasis). */
  preEmphasis?: boolean;
  /** Percentile of |audio| that the limiter drives to full deviation (default 99.5). */
  limiterPercentile?: number;
}

/** |x| value below which the given fraction of non-silent samples fall. */
function percentileAbs_(buf: Float32Array, fraction: number): number {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    peak = Math.max(peak, Math.abs(buf[i]));
  }
  if (peak === 0) {
    return 0;
  }
  // Histogram over [0, peak]; samples under 1 % of peak count as silence.
  const bins = 2048;
  const hist = new Uint32Array(bins);
  let active = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a < peak * 0.01) {
      continue;
    }
    hist[Math.min(bins - 1, Math.floor((a / peak) * bins))]++;
    active++;
  }
  const target = active * fraction;
  let acc = 0;
  for (let b = 0; b < bins; b++) {
    acc += hist[b];
    if (acc >= target) {
      return ((b + 1) / bins) * peak;
    }
  }

  return peak;
}

/** Instantaneous-frequency track (Hz) at the receiver sample rate. */
export interface FmModulation {
  readonly sampleRate: number;
  readonly deviationHz: Float32Array;
  readonly peakDeviationHz: number;
  readonly preEmphasis: boolean;
  readonly audioLowHz: number;
  readonly audioHighHz: number;
}

function audioBandSections(lowHz: number, highHz: number, sampleRate: number): Biquad[] {
  return [
    Biquad.highpass(lowHz, sampleRate, BUTTER4_Q[0]),
    Biquad.highpass(lowHz, sampleRate, BUTTER4_Q[1]),
    Biquad.lowpass(highHz, sampleRate, BUTTER4_Q[0]),
    Biquad.lowpass(highHz, sampleRate, BUTTER4_Q[1]),
  ];
}

/**
 * Builds the transmitter's frequency-deviation track from clean speech. The
 * input is copied, never modified.
 */
export function prepareFmModulation(source: ArrayLike<number>, sourceRate: number, sampleRate: number, options: FmModulationOptions = {}): FmModulation {
  const peakDeviationHz = options.peakDeviationHz ?? FM_REFERENCE.peakDeviationHz;
  const audioLowHz = options.audioLowHz ?? FM_REFERENCE.audioLowHz;
  const audioHighHz = options.audioHighHz ?? FM_REFERENCE.audioHighHz;
  const preEmphasis = options.preEmphasis ?? true;
  const buf = resample(source, sourceRate, sampleRate);
  const chain: Biquad[] = [];
  if (preEmphasis) {
    chain.push(Biquad.firstOrder(FM_REFERENCE.preEmphasisTauS, EMPHASIS_POLE_TAU_S, sampleRate));
  }
  chain.push(...audioBandSections(audioLowHz, audioHighHz, sampleRate));
  runCascade(chain, buf);
  // Deviation limiter (IDC): set the gain so the loud syllables reach full
  // deviation, clip the rare peaks above it, then the post-limiter splatter
  // filter, then trim so the largest excursion is exactly the peak deviation.
  const level = percentileAbs_(buf, (options.limiterPercentile ?? 99.5) / 100);
  const pre = level > 0 ? 1 / level : 0;
  for (let i = 0; i < buf.length; i++) {
    buf[i] = Math.max(-1, Math.min(1, buf[i] * pre));
  }
  runCascade([Biquad.lowpass(audioHighHz, sampleRate, BUTTER4_Q[0]), Biquad.lowpass(audioHighHz, sampleRate, BUTTER4_Q[1])], buf);
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    peak = Math.max(peak, Math.abs(buf[i]));
  }
  const scale = peak > 0 ? peakDeviationHz / peak : 0;
  for (let i = 0; i < buf.length; i++) {
    buf[i] *= scale;
  }

  return { sampleRate, deviationHz: buf, peakDeviationHz, preEmphasis, audioLowHz, audioHighHz };
}

export interface FmReceiverParams {
  /** Receiver tuning minus carrier, Hz. */
  tuningOffsetHz: number;
  /** Receive (IF) filter full width at -6 dB, Hz. */
  filterWidthHz: number;
  /** Carrier-to-noise density at the receiver input, dB-Hz. */
  cn0DbHz: number;
  /** Squelch threshold in dB above the in-filter noise floor; 0 or less = open. */
  squelchDb: number;
  /** Output volume, 0..1. */
  volume: number;
  /** False when the antenna is disconnected or the transmitter is silent: noise only. */
  signalPresent: boolean;
  /** Pause playback: output ramps to silence and the bulletin position holds. */
  paused: boolean;
}

export const DEFAULT_FM_RECEIVER_PARAMS: Readonly<FmReceiverParams> = {
  tuningOffsetHz: 0,
  filterWidthHz: 15000,
  // About 25 dB C/N in a 15 kHz filter: a clean, full-quieting signal.
  cn0DbHz: 67,
  squelchDb: 0,
  volume: 0.8,
  signalPresent: true,
  paused: false,
};

export interface FmReceiverOptions {
  /** IF filter length; odd. Default 191 taps at 48 kHz (scaled with the rate): about a 0.9 kHz skirt. */
  firTaps?: number;
  /** Silence between repeats of the passage, seconds. */
  loopPauseS?: number;
  /** Seed for the noise generator (reproducible renders). */
  seed?: number;
  /** Gain from normalised discriminator output to the speaker. */
  outputGain?: number;
  /**
   * Audio-stage gain applied when no carrier dominates the filter (estimated in-filter CNR at or below
   * 3 dB, easing to no change at 12 dB CNR), dB. Default -18: with the recorded bulletin, open-squelch
   * hiss in a 25 kHz filter is then 1.7 dB under normal speech at the same volume (16.2 dB over it
   * without the cap), and narrower filters stay quieter in proportion (15 kHz -3.7 dB, 6 kHz -8.2 dB,
   * 3 kHz -12.1 dB). A weak signal near the threshold plays quieter too (C/N0 52 dB-Hz: about -3 dB).
   * The DSP before the audio stage is unchanged. 0 disables the cap.
   */
  hissCapDb?: number;
  /** Ramp/crossfade time for parameter changes, seconds (must stay under 0.1). */
  rampS?: number;
}

/** Live state the UI or a caption track can read after each block. */
export interface FmReceiverStatus {
  /** Seconds into the passage (counts on through the loop pause). */
  positionS: number;
  /** True while inside the loop pause. */
  inLoopPause: boolean;
  /** Number of completed passes through the passage. */
  loopCount: number;
  /** Estimated carrier-to-noise in the filter, dB (what the squelch sees). */
  estimatedCnrDb: number;
  squelchOpen: boolean;
}

/**
 * Stateful receiver. One instance per audio stream. Call process() with an
 * output buffer of any length; it fills it with mono audio.
 */
/** Default audio-stage hiss cap, dB (see FmReceiverOptions.hissCapDb). */
export const HISS_CAP_DB = -18;
/** Estimated in-filter CNR at or below which the full hiss cap applies, dB. */
const HISS_CAP_FULL_CNR_DB = 3;
/** Estimated in-filter CNR at or above which no hiss cap applies, dB. */
const HISS_CAP_NONE_CNR_DB = 12;

export class FmReceiverCore {
  readonly sampleRate: number;
  private readonly modulation_: FmModulation;
  private readonly taps_: number;
  private readonly loopPauseSamples_: number;
  private readonly outputGain_: number;
  private readonly rampSamples_: number;
  private readonly rng_: GaussianSource;
  private params_: FmReceiverParams;

  // Transmitter / channel state
  private pos_ = 0;
  private loopCount_ = 0;
  private phase_ = 0;
  private offsetNow_: number;
  private ampNow_: number;

  // IF filter: doubled circular delay lines for I and Q, two coefficient sets for crossfade
  private readonly bufI_: Float32Array;
  private readonly bufQ_: Float32Array;
  private writeIdx_ = 0;
  private coefA_: Float32Array;
  private coefB_: Float32Array | null = null;
  private fade_ = 1;
  private noiseBwA_ = 0;
  private noiseBwB_ = 0;

  // Discriminator and audio chain
  private prevI_ = 1;
  private prevQ_ = 0;
  private readonly post_: Biquad[];

  // Squelch, gain
  private powerAvg_ = 0;
  private readonly powerAlpha_: number;
  private squelchOpen_ = true;
  private gate_ = 1;
  private pendingSeek_ = -1;
  private seekGain_ = 1;
  private gainNow_: number;
  private readonly smoothAlpha_: number;
  private readonly hissCapDb_: number;
  private hissTarget_ = 1;
  private hissGain_ = 1;
  private readonly hissAlpha_: number;

  constructor(modulation: FmModulation, params: Partial<FmReceiverParams> = {}, options: FmReceiverOptions = {}) {
    this.modulation_ = modulation;
    this.sampleRate = modulation.sampleRate;
    // Scale the length with the rate so the skirt stays about 0.9 kHz wide.
    this.taps_ = (options.firTaps ?? Math.round((191 * this.sampleRate) / 48000)) | 1;
    this.loopPauseSamples_ = Math.round((options.loopPauseS ?? 2.5) * this.sampleRate);
    this.outputGain_ = options.outputGain ?? 3;
    this.hissCapDb_ = Math.min(0, options.hissCapDb ?? HISS_CAP_DB);
    const rampS = Math.min(0.09, options.rampS ?? 0.03);
    this.rampSamples_ = Math.max(1, Math.round(rampS * this.sampleRate));
    this.rng_ = new GaussianSource(options.seed);
    this.params_ = { ...DEFAULT_FM_RECEIVER_PARAMS, ...params };
    this.offsetNow_ = this.params_.tuningOffsetHz;
    this.ampNow_ = this.targetAmp_();
    this.bufI_ = new Float32Array(2 * this.taps_);
    this.bufQ_ = new Float32Array(2 * this.taps_);
    this.coefA_ = designLowpassFir(this.params_.filterWidthHz / 2, this.sampleRate, this.taps_);
    this.noiseBwA_ = FmReceiverCore.noiseBandwidth_(this.coefA_);
    const post: Biquad[] = [];
    if (modulation.preEmphasis) {
      post.push(Biquad.firstOrder(EMPHASIS_POLE_TAU_S, FM_REFERENCE.preEmphasisTauS, this.sampleRate));
    }
    post.push(...audioBandSections(modulation.audioLowHz, modulation.audioHighHz, this.sampleRate));
    this.post_ = post;
    this.powerAlpha_ = 1 - Math.exp(-1 / (0.02 * this.sampleRate));
    // One-pole smoothing whose 99 % settle time equals the ramp time.
    this.smoothAlpha_ = 1 - Math.exp(-4.6 / this.rampSamples_);
    // The hiss cap follows the CNR estimate over about 100 ms so speech peaks do not pump it.
    this.hissAlpha_ = 1 - Math.exp(-64 / (0.1 * this.sampleRate));
    // Start at the expected cap so the first 100 ms is not a burst of uncapped hiss.
    const cnr0 = this.params_.signalPresent ? this.params_.cn0DbHz - linearPowerToDb(Math.max(1, this.params_.filterWidthHz)) : -100;
    const t0 = Math.min(1, Math.max(0, (HISS_CAP_FULL_CNR_DB - cnr0) / (HISS_CAP_FULL_CNR_DB - HISS_CAP_NONE_CNR_DB)));
    this.hissTarget_ = dbToLinearAmplitude(this.hissCapDb_ * (1 - t0));
    this.hissGain_ = this.hissTarget_;
    this.gainNow_ = this.targetGain_();
    this.squelchOpen_ = this.params_.squelchDb <= 0;
    this.gate_ = this.squelchOpen_ ? 1 : 0;
  }

  get params(): Readonly<FmReceiverParams> {
    return this.params_;
  }

  /** Passage length without the loop pause, seconds. */
  get passageS(): number {
    return this.modulation_.deviationHz.length / this.sampleRate;
  }

  /** Passage plus loop pause, seconds. */
  get cycleS(): number {
    return (this.modulation_.deviationHz.length + this.loopPauseSamples_) / this.sampleRate;
  }

  /** IF filter group delay, samples (linear phase). */
  get groupDelaySamples(): number {
    return (this.taps_ - 1) / 2;
  }

  setParams(update: Partial<FmReceiverParams>): void {
    const prevWidth = this.params_.filterWidthHz;
    this.params_ = { ...this.params_, ...update };
    if (this.params_.filterWidthHz !== prevWidth) {
      this.retune_();
    }
  }

  /**
   * Jump to a point in the passage (0 = start). The modulation fades out over
   * 10 ms, the position jumps, and it fades back in, so there is no click.
   */
  seek(positionS: number): void {
    const cycle = this.modulation_.deviationHz.length + this.loopPauseSamples_;
    this.pendingSeek_ = Math.max(0, Math.min(cycle - 1, Math.round(positionS * this.sampleRate)));
  }

  /** Restart the current passage from its first word. */
  repeatPassage(): void {
    this.seek(0);
  }

  status(): FmReceiverStatus {
    const len = this.modulation_.deviationHz.length;
    const nb = this.fade_ < 1 && this.coefB_ ? this.noiseBwB_ : this.noiseBwA_;
    const cnr = this.powerAvg_ / Math.max(1e-12, nb) - 1;

    return {
      positionS: this.pos_ / this.sampleRate,
      inLoopPause: this.pos_ >= len,
      loopCount: this.loopCount_,
      estimatedCnrDb: linearPowerToDb(Math.max(1e-6, cnr)),
      squelchOpen: this.squelchOpen_,
    };
  }

  /** Fills `out` with the next out.length samples of receiver audio. */
  process(out: Float32Array): void {
    const n = out.length;
    if (this.params_.paused && this.gainNow_ < 1e-5) {
      out.fill(0);
      this.gainNow_ = 0;

      return;
    }
    const fs = this.sampleRate;
    const track = this.modulation_.deviationHz;
    const len = track.length;
    const cycle = len + this.loopPauseSamples_;
    const taps = this.taps_;
    const bufI = this.bufI_;
    const bufQ = this.bufQ_;
    const twoPiOverFs = (2 * Math.PI) / fs;
    const discScale = fs / (2 * Math.PI * this.modulation_.peakDeviationHz);
    const targetOffset = this.params_.tuningOffsetHz;
    const targetAmp = this.targetAmp_();
    const targetGain = this.targetGain_();
    const sa = this.smoothAlpha_;
    const fadeStep = 1 / this.rampSamples_;
    const squelchDb = this.params_.squelchDb;
    const advance = !this.params_.paused;
    const seekStep = 1 / (0.01 * fs);

    for (let i = 0; i < n; i++) {
      // Transmitter + channel: phase-continuous carrier at the (ramped) offset.
      if (this.pendingSeek_ >= 0) {
        this.seekGain_ -= seekStep;
        if (this.seekGain_ <= 0) {
          this.seekGain_ = 0;
          this.pos_ = this.pendingSeek_;
          this.pendingSeek_ = -1;
        }
      } else if (this.seekGain_ < 1) {
        this.seekGain_ = Math.min(1, this.seekGain_ + seekStep);
      }
      const dev = advance && this.pos_ < len ? track[this.pos_] * this.seekGain_ : 0;
      if (advance && ++this.pos_ >= cycle) {
        this.pos_ = 0;
        this.loopCount_++;
      }
      this.offsetNow_ += (targetOffset - this.offsetNow_) * sa;
      this.ampNow_ += (targetAmp - this.ampNow_) * sa;
      this.phase_ += twoPiOverFs * (dev + this.offsetNow_);
      if (this.phase_ > Math.PI) {
        this.phase_ -= 2 * Math.PI;
      } else if (this.phase_ < -Math.PI) {
        this.phase_ += 2 * Math.PI;
      }
      // Receiver noise: unit total power per complex sample.
      const xi = this.ampNow_ * Math.cos(this.phase_) + this.rng_.next() * Math.SQRT1_2;
      const xq = this.ampNow_ * Math.sin(this.phase_) + this.rng_.next() * Math.SQRT1_2;

      // IF filter (complex low-pass = band-pass centred on the tuned frequency).
      const w = this.writeIdx_;
      bufI[w] = xi;
      bufI[w + taps] = xi;
      bufQ[w] = xq;
      bufQ[w + taps] = xq;
      this.writeIdx_ = w + 1 === taps ? 0 : w + 1;
      const start = w + 1;
      let yi = 0;
      let yq = 0;
      const ca = this.coefA_;
      for (let k = 0; k < taps; k++) {
        const c = ca[k];
        yi += c * bufI[start + k];
        yq += c * bufQ[start + k];
      }
      if (this.coefB_) {
        let bi = 0;
        let bq = 0;
        const cb = this.coefB_;
        for (let k = 0; k < taps; k++) {
          const c = cb[k];
          bi += c * bufI[start + k];
          bq += c * bufQ[start + k];
        }
        this.fade_ += fadeStep;
        if (this.fade_ >= 1) {
          this.coefA_ = cb;
          this.noiseBwA_ = this.noiseBwB_;
          this.coefB_ = null;
          this.fade_ = 1;
          yi = bi;
          yq = bq;
        } else {
          const f = this.fade_;
          yi = yi * (1 - f) + bi * f;
          yq = yq * (1 - f) + bq * f;
        }
      }

      // Power squelch on the filtered IF.
      const p = yi * yi + yq * yq;
      this.powerAvg_ += (p - this.powerAvg_) * this.powerAlpha_;

      // Polar discriminator: angle of z[n] * conj(z[n-1]).
      const re = yi * this.prevI_ + yq * this.prevQ_;
      const im = yq * this.prevI_ - yi * this.prevQ_;
      this.prevI_ = yi;
      this.prevQ_ = yq;
      let a = Math.atan2(im, re) * discScale;
      for (const s of this.post_) {
        a = s.process(a);
      }

      if ((i & 63) === 0) {
        this.updateSquelch_(squelchDb);
        this.hissGain_ += (this.hissTarget_ - this.hissGain_) * this.hissAlpha_;
      }
      this.gate_ += ((this.squelchOpen_ ? 1 : 0) - this.gate_) * sa;
      this.gainNow_ += (targetGain - this.gainNow_) * sa;
      const v = a * this.gainNow_ * this.gate_ * this.hissGain_;
      // Soft limit, like an audio stage running out of headroom on loud hiss.
      out[i] = v > 1 || v < -1 ? Math.tanh(v) : v - (v * v * v) / 12;
    }
  }

  private updateSquelch_(squelchDb: number): void {
    const nb = this.coefB_ ? this.noiseBwB_ : this.noiseBwA_;
    const cnr = this.powerAvg_ / Math.max(1e-12, nb) - 1;
    const cnrDb = linearPowerToDb(Math.max(1e-6, cnr));
    const t = Math.min(1, Math.max(0, (HISS_CAP_FULL_CNR_DB - cnrDb) / (HISS_CAP_FULL_CNR_DB - HISS_CAP_NONE_CNR_DB)));
    this.hissTarget_ = dbToLinearAmplitude(this.hissCapDb_ * (1 - t));
    if (squelchDb <= 0) {
      this.squelchOpen_ = true;

      return;
    }
    const hysteresis = this.squelchOpen_ ? -1.5 : 0;
    this.squelchOpen_ = cnrDb > squelchDb + hysteresis;
  }

  private retune_(): void {
    const next = designLowpassFir(this.params_.filterWidthHz / 2, this.sampleRate, this.taps_);
    if (this.coefB_) {
      // A change during a crossfade: settle on whichever is dominant, fade to the newest.
      if (this.fade_ > 0.5) {
        this.coefA_ = this.coefB_;
        this.noiseBwA_ = this.noiseBwB_;
      }
    }
    this.coefB_ = next;
    this.noiseBwB_ = FmReceiverCore.noiseBandwidth_(next);
    this.fade_ = 0;
  }

  private targetAmp_(): number {
    if (!this.params_.signalPresent) {
      return 0;
    }

    // Noise power is 1 per complex sample, so N0 = 1 / fs.
    return Math.sqrt(dbToLinearPower(this.params_.cn0DbHz) / this.sampleRate);
  }

  private targetGain_(): number {
    if (this.params_.paused) {
      return 0;
    }

    return Math.max(0, Math.min(1, this.params_.volume)) * this.outputGain_;
  }

  /** Noise power passed by the filter for unit-power white input (sum of h^2). */
  private static noiseBandwidth_(h: Float32Array): number {
    let s = 0;
    for (let k = 0; k < h.length; k++) {
      s += h[k] * h[k];
    }

    return s;
  }
}

/**
 * What a perfect receiver would play: the transmitter's deviation track through
 * the same de-emphasis and audio band-pass, normalised like the discriminator.
 * Used as the reference for quality measurements.
 */
export function idealDemodReference(modulation: FmModulation): Float32Array {
  const buf = new Float32Array(modulation.deviationHz.length);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = modulation.deviationHz[i] / modulation.peakDeviationHz;
  }
  const post: Biquad[] = [];
  if (modulation.preEmphasis) {
    post.push(Biquad.firstOrder(EMPHASIS_POLE_TAU_S, FM_REFERENCE.preEmphasisTauS, modulation.sampleRate));
  }
  post.push(...audioBandSections(modulation.audioLowHz, modulation.audioHighHz, modulation.sampleRate));
  runCascade(post, buf);

  return buf;
}
