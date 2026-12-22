/**
 * Pure helpers of the receiver engine: display mapping, hardware centre choice, test signal, continuity report.
 * No worker or DOM globals, so all of it is unit tested.
 */

import type { ContinuityReport, ContinuityVerdict, LossObservability } from '@klgs/rf-environment';
import { continuityVerdict } from '@klgs/rf-environment';
import type { DemodMode } from '@rftk/demod';
import type { AudioStats, CostStats, DiscontinuityCause, DspStats, IoContinuity } from './protocol';

/** Part of the sampled bandwidth that is clear of the anti-alias filter's edge, as a fraction of the sample rate. */
export const USABLE_FRACTION = 0.84;
/** Views this narrow or narrower keep the hardware centre (and its leftover DC spike) outside the picture. */
const OFFSET_TUNE_MAX_SPAN_HZ = 500_000;
/** The centre spike counts as inside a view when it is nearer than this to the view's edge. */
const SPIKE_GUARD_HZ = 25_000;
/** Extra room beyond the guard when the offset is chosen, so rounding to a kilohertz cannot bring the spike back in. */
const SPIKE_MARGIN_HZ = 5_000;

/** Display spans the bench offers beyond the simulated radio's 2 MHz while the engine runs: 4 MHz, then the usable band. */
export const WIDE_SPAN_STEP_HZ = 4_000_000;

/**
 * Extra display spans for a captured band of `sampleRateHz`. "Full" is the usable band (`USABLE_FRACTION` of the sample
 * rate, 6.72 MHz at 8 MS/s): beyond it the anti-alias filter rolls off and the picture would have blank or sagging edges.
 * Empty when the rate is unknown. The 4 MHz step is left out when the usable band is not wider than it.
 */
export function wideSpans(sampleRateHz: number): { hz: number; full: boolean }[] {
  if (!(sampleRateHz > 0)) {
    return [];
  }
  const full = Math.floor((sampleRateHz * USABLE_FRACTION) / 1000) * 1000;
  const out: { hz: number; full: boolean }[] = [];
  if (WIDE_SPAN_STEP_HZ < full) {
    out.push({ hz: WIDE_SPAN_STEP_HZ, full: false });
  }
  if (full > 2_000_000) {
    out.push({ hz: full, full: true });
  }

  return out;
}

/**
 * Resample a spectrum onto a display. `dbfs` is in FFT order (DC at index 0). `out[b]` gets the mean linear power
 * (full scale = 1) of the FFT bins display bin `b` covers, for a display `spanHz` wide centred `viewOffsetHz` from the
 * hardware centre; display bins outside the sampled bandwidth get `fill`. `scratch` must be as long as `dbfs`.
 * Returns the median level in dBFS.
 */
export function mapSpectrum(dbfs: Float32Array, sampleRateHz: number, viewOffsetHz: number, spanHz: number, out: Float32Array, fill: number, scratch: Float32Array): number {
  const n = dbfs.length;
  const fs = sampleRateHz;
  const binHz = fs / n;
  const bins = out.length;
  const lo = viewOffsetHz - spanHz / 2;
  const perBin = spanHz / bins;
  for (let b = 0; b < bins; b++) {
    const f0 = lo + b * perBin;
    const f1 = f0 + perBin;
    if (f1 <= -fs / 2 || f0 >= fs / 2) {
      out[b] = fill;
      continue;
    }
    if (perBin < binHz) {
      // Zoomed in past the FFT bins: join the bin centres with a line (in dB), as a spectrum display does, in place
      // of drawing each bin as a flat step. This adds no resolution; the bin width is reported with the picture.
      const x = ((f0 + f1) / 2 + fs / 2) / binHz - 0.5;
      const ka = Math.max(0, Math.min(n - 1, Math.floor(x)));
      const kb = Math.min(n - 1, ka + 1);
      const t = Math.max(0, Math.min(1, x - ka));
      out[b] = 10 ** ((dbfs[(ka + n / 2) % n] * (1 - t) + dbfs[(kb + n / 2) % n] * t) / 10);
      continue;
    }
    let k0 = Math.floor((Math.max(f0, -fs / 2) + fs / 2) / binHz);
    let k1 = Math.ceil((Math.min(f1, fs / 2) + fs / 2) / binHz);
    k0 = Math.max(0, Math.min(n - 1, k0));
    k1 = Math.max(k0 + 1, Math.min(n, k1));
    let acc = 0;
    for (let k = k0; k < k1; k++) {
      // k counts from -fs/2; FFT order has DC at index 0
      acc += 10 ** (dbfs[(k + n / 2) % n] / 10);
    }
    out[b] = acc / (k1 - k0);
  }
  scratch.set(dbfs);
  scratch.sort();

  return scratch[n >> 1];
}

/**
 * Hardware centre for a view. A retune breaks the sample stream, so the centre stays where it is while the view fits
 * inside the usable band and the centre spike is not inside a narrow view. Otherwise the view is re-centred, offset by
 * an eighth of the sample rate when the view is narrow so the spike stays out of it, on the side the view came from.
 * The offset grows when an eighth of the rate would leave the spike at the view's edge (a 500 kHz view at 2 MS/s:
 * the two choices each put the spike on the other edge and the radio retuned for ever). When no offset both clears
 * the view and keeps it inside the usable band, the view is centred and the spike is accepted: one stable answer.
 */
export function chooseCentre(view: { centerHz: number; spanHz: number }, currentHz: number, sampleRateHz: number, usableFraction: number = USABLE_FRACTION): number {
  const half = (sampleRateHz * usableFraction) / 2;
  const lo = view.centerHz - view.spanHz / 2;
  const hi = view.centerHz + view.spanHz / 2;
  const narrow = view.spanHz <= OFFSET_TUNE_MAX_SPAN_HZ;
  const fits = lo >= currentHz - half && hi <= currentHz + half;
  // The offset that keeps the spike clear of a narrow view by more than the guard, and whether the view still fits
  const offset = Math.max(sampleRateHz / 8, view.spanHz / 2 + SPIKE_GUARD_HZ + SPIKE_MARGIN_HZ);
  const canOffset = narrow && offset + view.spanHz / 2 <= half;
  const spikeInside = canOffset && currentHz >= lo - SPIKE_GUARD_HZ && currentHz <= hi + SPIKE_GUARD_HZ;
  if (fits && !spikeInside) {
    return currentHz;
  }
  // Put the spike behind the direction of travel, so tuning on the same way has the most room before the next retune.
  // The view reached the spike from below, or left the band upwards: the operator is tuning up, the centre goes below.
  const tuningUp = fits ? view.centerHz < currentHz : view.centerHz > currentHz;
  const want = canOffset ? view.centerHz + (tuningUp ? -1 : 1) * offset : view.centerHz;

  return Math.round(want / 1000) * 1000;
}

export interface TestTone {
  /** Absolute frequency, Hz. */
  frequencyHz: number;
  /** Peak amplitude in 8-bit counts. */
  amplitude: number;
  /** Frequency modulation by a single audio tone; absent for a plain carrier. */
  fm?: { toneHz: number; deviationHz: number };
}

/** The test signal's two carriers for a receiver first centred on `centreHz`: a strong one above, a weak one below. */
export function testSignalTones(centreHz: number, sampleRateHz: number): TestTone[] {
  return [
    { frequencyHz: centreHz + sampleRateHz / 8, amplitude: 40 },
    { frequencyHz: centreHz - (5 * sampleRateHz) / 16, amplitude: 8 },
    // A narrow FM station carrying a 1 kHz tone at 2.5 kHz deviation (a 12.5 kHz channel), for the receiver and audio checks
    { frequencyHz: centreHz + sampleRateHz / 16, amplitude: 30, fm: { toneHz: 1000, deviationHz: 2500 } },
  ];
}

/**
 * One block of the built-in test signal, 8-bit interleaved I and Q: carriers at fixed absolute frequencies plus a little
 * noise, as seen by a receiver centred on `centreHz`. Like real signals, the carriers stay where they are when the
 * receiver retunes, and one outside the sampled band is simply not there. Each carrier is moved to the nearest
 * frequency that completes a whole number of cycles in the block (under 31 Hz at 8 MS/s and 131072 samples), so the
 * same block repeated is a continuous signal. A station's modulating tone is moved the same way (1 kHz becomes
 * 976.5625 Hz at 8 MS/s and 131072 samples).
 */
export function testSignalBlock(samples: number, sampleRateHz: number, centreHz: number, tones: readonly TestTone[]): Int8Array {
  const out = new Int8Array(samples * 2);
  let seed = 0x2545f491;
  const noise = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;

    return ((seed >>> 0) / 0xffffffff - 0.5) * 6;
  };
  const inBand = tones
    .map((t) => {
      // The modulating tone also completes whole cycles in the block, so the repeated block stays continuous
      const toneCycles = t.fm ? Math.max(1, Math.round((t.fm.toneHz * samples) / sampleRateHz)) : 0;

      return {
        cycles: Math.round(((t.frequencyHz - centreHz) / sampleRateHz) * samples),
        amplitude: t.amplitude,
        toneCycles,
        // Modulation index: deviation over the tone frequency actually used
        beta: t.fm && toneCycles > 0 ? t.fm.deviationHz / ((toneCycles * sampleRateHz) / samples) : 0,
      };
    })
    .filter((t) => Math.abs(t.cycles) < samples / 2);
  for (let i = 0; i < samples; i++) {
    let re = noise();
    let im = noise();
    for (const t of inBand) {
      // Reduce the phase before the trigonometry so it stays exact over a long block
      let ph = (2 * Math.PI * ((t.cycles * i) % samples)) / samples;
      if (t.beta > 0) {
        ph += t.beta * Math.sin((2 * Math.PI * ((t.toneCycles * i) % samples)) / samples);
      }
      re += t.amplitude * Math.cos(ph);
      im += t.amplitude * Math.sin(ph);
    }
    out[2 * i] = Math.round(re);
    out[2 * i + 1] = Math.round(im);
  }

  return out;
}

export interface ContinuitySummary {
  report: ContinuityReport;
  verdict: ContinuityVerdict;
  /** One plain sentence for the operator. */
  headline: string;
  /** Blocks the DSP worker finished later than real time. A timing fault, not lost samples. */
  lateBlocks: number;
  /** Loss this software caused: refused blocks, or gaps in the sample count nothing explains. Must stay false. */
  applicationLoss: boolean;
  /** Loss on the USB path that this computer saw: failed or short transfers, or sent bytes that never arrived. */
  transportLoss: boolean;
  /** Loss the radio itself reported (its buffer overran). Outside this software's control. */
  hardwareLoss: boolean;
  /** Stream breaks by cause since the session started. */
  breaks: Record<DiscontinuityCause, number>;
}

/** What a HackRF over WebUSB can observe. The firmware counts overruns but not the bytes they cost. */
export const HACKRF_LOSS_OBSERVABILITY: LossObservability = { device: 'detected', transport: 'detected', application: 'exact' };
/** What an RTL-SDR over WebUSB can observe: no counters on the radio, only failed or short USB transfers. */
export const RTLSDR_LOSS_OBSERVABILITY: LossObservability = { device: 'none', transport: 'detected', application: 'exact' };
export const TEST_SIGNAL_LOSS_OBSERVABILITY: LossObservability = { device: 'none', transport: 'none', application: 'exact' };

/**
 * Builds the continuity report and its verdict from what the two workers counted. `clockUncertaintyPpm` is how far this
 * computer's clock may be off; the edge-timing term is added here.
 */
export function summariseContinuity(
  io: IoContinuity,
  dsp: DspStats | null,
  nominalSampleRateHz: number,
  observable: LossObservability,
  clockUncertaintyPpm = 50
): ContinuitySummary {
  const elapsedS = io.elapsedMs / 1000;
  const measuredRate = elapsedS > 0 ? io.samplesSinceFirst / elapsedS : nominalSampleRateHz;
  const report: ContinuityReport = {
    samplesDelivered: io.samplesDelivered,
    elapsedNs: String(Math.round(io.elapsedMs * 1e6)),
    nominalSampleRateHz,
    applicationLostSamples: io.applicationLostSamples,
    ringDroppedFrames: io.blocksRefused,
    // Samples the DSP worker could not take are counted where they were refused (ringDroppedFrames)
    dspOverruns: 0,
    transportFailures: io.transportFailures,
    transportShortTransfers: io.shortTransfers,
    discontinuities: Object.values(io.breaks).reduce((a, b) => a + b, 0),
    deviceOverrunEvents: io.deviceOverrunEvents,
    deviceLongestOverrunBytes: io.deviceLongestOverrunBytes,
    deviceSentMinusHostBytes: io.deviceSentMinusHostBytes,
    unknownLossEvents: dsp?.indexGaps ?? 0,
    rateErrorPpm: elapsedS > 1 ? (measuredRate / nominalSampleRateHz - 1) * 1e6 : 0,
    // One block of timing slack at each end of the measurement, plus the clock itself
    rateErrorUncertaintyPpm: clockUncertaintyPpm + (elapsedS > 0 ? (2 * 0.033) / elapsedS : 1) * 1e6,
    audioUnderruns: null,
  };
  const verdict = continuityVerdict(report, observable);

  return {
    report,
    verdict,
    headline: headlineFor(report, verdict, io),
    lateBlocks: dsp?.lateBlocks ?? 0,
    applicationLoss: io.applicationLostSamples !== '0' || io.blocksRefused > 0 || (dsp?.indexGaps ?? 0) > 0,
    transportLoss: io.transportFailures + io.shortTransfers > 0 || (io.deviceSentMinusHostBytes ?? 0) !== 0,
    hardwareLoss: (io.deviceOverrunEvents ?? 0) > 0,
    breaks: io.breaks,
  };
}

function headlineFor(r: ContinuityReport, verdict: ContinuityVerdict, io: IoContinuity): string {
  if (verdict === 'loss') {
    const parts: string[] = [];
    if ((r.deviceOverrunEvents ?? 0) > 0) {
      parts.push(`the radio overran ${r.deviceOverrunEvents} time${r.deviceOverrunEvents === 1 ? '' : 's'} (longest ${r.deviceLongestOverrunBytes ?? '?'} bytes)`);
    }
    if (r.applicationLostSamples !== '0') {
      parts.push(`${r.applicationLostSamples} samples refused because processing fell behind`);
    }
    if (r.transportFailures + r.transportShortTransfers > 0) {
      parts.push(`${r.transportFailures + r.transportShortTransfers} USB transfers failed or came back short`);
    }
    if ((r.deviceSentMinusHostBytes ?? 0) > 0) {
      parts.push(`${r.deviceSentMinusHostBytes} bytes sent by the radio never arrived`);
    }
    if (r.unknownLossEvents > 0) {
      parts.push(`${r.unknownLossEvents} gaps in the sample count`);
    }

    return `Samples were lost: ${parts.join('; ')}.`;
  }
  if (verdict === 'inconsistent') {
    return 'The loss counters contradict each other, so nothing can be said about lost samples.';
  }
  if (verdict === 'no-loss-proven') {
    return 'No samples lost: the radio counted no overruns and every byte it sent arrived.';
  }
  if (io.countersSupported === false) {
    return 'No loss seen, but this radio firmware cannot report its own overruns.';
  }
  if (io.countersSupported === null) {
    return 'No loss seen. This source has no device counters to confirm it.';
  }

  return 'No loss seen so far: the radio reports no overruns. Sent and received bytes are compared when it stops.';
}

// ---- channel -------------------------------------------------------------------------------------------------------

/**
 * Low-pass filter for the first conversion of a channel: `count` taps at the wideband rate, cut off at half the channel
 * rate (Blackman-windowed sinc, unity gain at zero frequency). With 161 taps at 8 MS/s and a 500 kHz channel the
 * response is flat to about 113 kHz and down by the window's stop-band (about 74 dB) from 387 kHz, so what folds back
 * into the channel on decimation lands outside the 110 kHz the receiver uses.
 */
export function channelFilterTaps(count: number, sampleRateHz: number, channelRateHz: number): number[] {
  const fc = channelRateHz / 2 / sampleRateHz;
  const mid = (count - 1) / 2;
  const taps: number[] = [];
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const x = i - mid;
    const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (count - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (count - 1));
    taps.push(sinc * w);
    sum += sinc * w;
  }

  return taps.map((t) => t / sum);
}

/** Broadcast FM band, Hz: FM tuned inside it is wide FM. */
const BROADCAST_FM_HZ: readonly [number, number] = [87_500_000, 108_000_000];

/** The demodulator for a receiver mode as the program names it ('FM', 'AM', 'USB', 'LSB', 'CW', digital modes). */
export function demodModeFor(mode: string, tunedHz: number): DemodMode {
  switch (mode) {
    case 'AM':
      return 'am';
    case 'LSB':
      return 'lsb';
    case 'CW':
      return 'cw';
    case 'USB':
    case 'FT8':
    case 'PKT':
      // Data modes are received as upper sideband audio
      return 'usb';
    default:
      return tunedHz >= BROADCAST_FM_HZ[0] && tunedHz <= BROADCAST_FM_HZ[1] ? 'wfm' : 'nfm';
  }
}

/** How far from the tuned frequency a channel of this mode and bandwidth reaches, Hz. */
export function channelHalfWidthHz(mode: DemodMode, bandwidthHz: number): number {
  if (mode === 'usb' || mode === 'lsb') {
    // One sideband, starting 300 Hz from the carrier
    return 300 + bandwidthHz;
  }
  if (mode === 'cw') {
    // The carrier sits at zero and is heard at the pitch; the filter is around the pitch
    return 1000 + bandwidthHz / 2;
  }

  return bandwidthHz / 2;
}

/** Running distribution of a cost in ms: mean and worst exactly, percentiles to 0.02 ms (to 0.5 ms above 40 ms). */
export class CostHistogram {
  private static readonly FINE_MS = 0.02;
  private static readonly FINE_BINS = 2000;
  private static readonly COARSE_MS = 0.5;
  private static readonly COARSE_BINS = 2000;
  private readonly fine_ = new Uint32Array(CostHistogram.FINE_BINS);
  private readonly coarse_ = new Uint32Array(CostHistogram.COARSE_BINS);
  private n_ = 0;
  private sum_ = 0;
  private max_ = 0;

  reset(): void {
    this.fine_.fill(0);
    this.coarse_.fill(0);
    this.n_ = 0;
    this.sum_ = 0;
    this.max_ = 0;
  }

  add(ms: number): void {
    if (!(ms >= 0)) {
      return;
    }
    this.n_++;
    this.sum_ += ms;
    this.max_ = Math.max(this.max_, ms);
    const fineLimit = CostHistogram.FINE_MS * CostHistogram.FINE_BINS;
    if (ms < fineLimit) {
      this.fine_[Math.floor(ms / CostHistogram.FINE_MS)]++;
    } else {
      this.coarse_[Math.min(CostHistogram.COARSE_BINS - 1, Math.floor((ms - fineLimit) / CostHistogram.COARSE_MS))]++;
    }
  }

  /** Upper edge of the bin holding the q-th quantile (so never an underestimate by more than a bin). */
  quantile(q: number): number {
    if (this.n_ === 0) {
      return 0;
    }
    const want = Math.ceil(q * this.n_);
    let seen = 0;
    for (let i = 0; i < CostHistogram.FINE_BINS; i++) {
      seen += this.fine_[i];
      if (seen >= want) {
        return Math.min(this.max_, (i + 1) * CostHistogram.FINE_MS);
      }
    }
    const fineLimit = CostHistogram.FINE_MS * CostHistogram.FINE_BINS;
    for (let i = 0; i < CostHistogram.COARSE_BINS; i++) {
      seen += this.coarse_[i];
      if (seen >= want) {
        return Math.min(this.max_, fineLimit + (i + 1) * CostHistogram.COARSE_MS);
      }
    }

    return this.max_;
  }

  summary(): CostStats {
    return { mean: this.n_ ? this.sum_ / this.n_ : 0, p95: this.quantile(0.95), p99: this.quantile(0.99), max: this.max_ };
  }
}

// ---- audio ---------------------------------------------------------------------------------------------------------

export interface LatencyEstimate {
  /** From a block reaching this computer to its first audio leaving the sound card, ms. Measured. */
  hostMs: number;
  /**
   * Antenna to speaker: `hostMs`, plus the block's own length (its first sample was captured that long before the block
   * arrived), plus the delay of the channel and audio filters (the audio at the head of a chunk comes from signal that
   * much older). In a steady stream every sample waits the same. The radio's internal buffer (under 2 ms at 8 MS/s) and
   * the USB transfer itself are not included: they cannot be timed from here.
   */
  antennaToSpeakerMs: number;
}

/**
 * Latency from the worklet's probe. `outputTimestamp` is `AudioContext.getOutputTimestamp()`: the context time being
 * heard at a given `performance.now()`. `timeOriginMs` turns that into the epoch clock the workers stamp blocks with.
 */
export function latencyFromProbe(
  stats: Pick<AudioStats, 'probe' | 'outputRateHz'>,
  outputTimestamp: { contextTime: number; performanceTime: number },
  timeOriginMs: number,
  filterDelayMs: number
): LatencyEstimate | null {
  const p = stats.probe;
  if (!p || !(outputTimestamp.performanceTime > 0)) {
    return null;
  }
  const playedContextS = p.playedAtFrame / stats.outputRateHz;
  const heardAtMs = timeOriginMs + outputTimestamp.performanceTime + (playedContextS - outputTimestamp.contextTime) * 1000;
  const hostMs = heardAtMs - p.arrivedAtMs;

  return { hostMs, antennaToSpeakerMs: hostMs + p.blockMs + filterDelayMs };
}

// ---- squelch -----------------------------------------------------------------------------------------------------------

/** Squelch threshold per slider step, dB above the noise in the receive filter: the prototype receiver's mapping (real-receiver.ts). */
export const SQUELCH_DB_PER_STEP = 2;
/** The gate closes this far below the opening threshold, dB, so a signal sitting on the threshold does not chatter. */
export const SQUELCH_HYSTERESIS_DB = 3;
/** The gate stays open this long after the level drops below the closing threshold, ms: rides over fades and gaps in speech. */
export const SQUELCH_HANG_MS = 250;
/** Time for the audio gain to travel between silent and full, ms. Short enough to be inaudible as a delay, long enough not to click. */
export const SQUELCH_FADE_MS = 5;
/** The attack: the gate opens on the first block whose level is above the threshold, so it is one block (about 16 ms) at most and no speech is clipped. */
export const SQUELCH_ATTACK_BLOCKS = 1;

/** The slider position (0 to 10; 0 is off) as dB of signal above the noise; 0 means the squelch is off. */
export function squelchThresholdDb(step: number): number {
  return Number.isFinite(step) && step > 0 ? step * SQUELCH_DB_PER_STEP : 0;
}

/**
 * Noise power in a channel of `bandwidthHz`, dBFS. `floorDbfs` is the noise over the whole sampled band (complex
 * samples at `sampleRateHz`, so the band is `sampleRateHz` wide). White noise power is proportional to bandwidth, so
 * the channel's share is floor + 10 log10(bandwidth / sampleRate).
 */
export function channelNoiseDbfs(floorDbfs: number, bandwidthHz: number, sampleRateHz: number): number {
  return floorDbfs + 10 * Math.log10(Math.max(1, bandwidthHz) / Math.max(1, sampleRateHz));
}

/** Carrier squelch gate: opens above the threshold, closes below it minus the hysteresis after the hang time. */
export class SquelchGate {
  private open_ = false;
  private hangMs_ = 0;
  private gain_ = 0;

  get open(): boolean {
    return this.open_;
  }

  /** Forget the state (new channel): closed and silent, so the first block decides. */
  reset(): void {
    this.open_ = false;
    this.hangMs_ = 0;
    this.gain_ = 0;
  }

  /**
   * One block's decision. `excessDb` is channel power over channel noise, `thresholdDb` from `squelchThresholdDb`
   * (0 = off, always open), `blockMs` the block's duration.
   */
  update(excessDb: number, thresholdDb: number, blockMs: number): boolean {
    if (thresholdDb <= 0) {
      // Off: everything passes untouched, from the first sample
      this.open_ = true;
      this.hangMs_ = 0;
      this.gain_ = 1;

      return true;
    }
    if (excessDb >= thresholdDb) {
      this.open_ = true;
      this.hangMs_ = SQUELCH_HANG_MS;
    } else if (this.open_ && excessDb < thresholdDb - SQUELCH_HYSTERESIS_DB) {
      this.hangMs_ -= blockMs;
      if (this.hangMs_ <= 0) {
        this.open_ = false;
        this.hangMs_ = 0;
      }
    } else if (this.open_) {
      // Between the two thresholds: the state holds, and the hang time is not running
      this.hangMs_ = SQUELCH_HANG_MS;
    }

    return this.open_;
  }

  /** Scales `audio` in place toward the gate's state, moving at most 1/fade per sample, so open and close are ramps. */
  applyGain(audio: Float32Array, audioRateHz: number): void {
    const target = this.open_ ? 1 : 0;
    const step = 1 / Math.max(1, Math.round((audioRateHz * SQUELCH_FADE_MS) / 1000));
    let g = this.gain_;
    for (let i = 0; i < audio.length; i++) {
      g = g < target ? Math.min(target, g + step) : Math.max(target, g - step);
      audio[i] *= g;
    }
    this.gain_ = g;
  }
}

/**
 * Largest |pre-emphasised audio| of a looped clip, in units of audio full scale, as rftk's FmAudioSource reads it from
 * its cubic through the pre-emphasised samples (y = x + c (x - previous), cyclic, c = tau times the audio rate). The
 * source's peak deviation is its nominal deviation times this. Computed on the fly: no tables and no copy of the clip.
 */
export function preemphasisPeak(samples: Float32Array, c: number): number {
  const n = samples.length;
  if (n === 0) {
    return 0;
  }
  const y = (j0: number): number => {
    const j = j0 < 0 || j0 >= n ? ((j0 % n) + n) % n : j0;
    const cur = samples[j] as number;
    const prev = samples[j > 0 ? j - 1 : n - 1] as number;

    return cur + c * (cur - prev);
  };
  let x0 = y(-1);
  let x1 = y(0);
  let x2 = y(1);
  let x3 = y(2);
  let peak = 0;
  for (let k = 0; k < n; k++) {
    // Catmull-Rom segment between x1 and x2: a + b f + cc f^2 + d f^3
    const b = 0.5 * (x2 - x0);
    const cc = x0 - 2.5 * x1 + 2 * x2 - 0.5 * x3;
    const d = -0.5 * x0 + 1.5 * x1 - 1.5 * x2 + 0.5 * x3;
    peak = Math.max(peak, Math.abs(x1), Math.abs(x2));
    const qa = 3 * d;
    const qb = 2 * cc;
    let f1 = Number.NaN;
    let f2 = Number.NaN;
    if (Math.abs(qa) < 1e-300) {
      f1 = qb !== 0 ? -b / qb : Number.NaN;
    } else {
      const disc = qb * qb - 4 * qa * b;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        f1 = (-qb + sq) / (2 * qa);
        f2 = (-qb - sq) / (2 * qa);
      }
    }
    if (f1 > 0 && f1 < 1) {
      peak = Math.max(peak, Math.abs(x1 + f1 * (b + f1 * (cc + f1 * d))));
    }
    if (f2 > 0 && f2 < 1) {
      peak = Math.max(peak, Math.abs(x1 + f2 * (b + f2 * (cc + f2 * d))));
    }
    x0 = x1;
    x1 = x2;
    x2 = x3;
    x3 = y(k + 3);
  }

  return peak;
}
