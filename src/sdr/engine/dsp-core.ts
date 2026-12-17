/**
 * The signal processing of the receiver engine, free of worker globals so it runs the same in the DSP worker, in unit
 * tests and in benchmarks. On each block of samples it runs two rftk WebAssembly pipelines: one for the wideband
 * spectrum the page draws, one that converts the tuned channel down to 500 kHz. The channel then goes through an rftk
 * demodulator and the audio is handed to the caller, which posts it straight to the audio worklet.
 *
 * Tuning inside the channel's span moves only the demodulator's own fine mixer (phase-continuous, no restart). The
 * first conversion is rebuilt only when the tuning leaves that span, and the hardware is never retuned from here.
 */
import { ChannelReceiver, DEFAULT_BANDWIDTH_HZ, type DemodMode } from '@rftk/demod';
import type { WasmBackend, WasmPipeline } from '@rftk/dsp-wasm';
import { CostHistogram, channelFilterTaps, channelHalfWidthHz } from './engine-math';
import {
  AUDIO_RATE_HZ,
  type AudioMessage,
  type BlockMessage,
  CHANNEL_RATE_HZ,
  type ChannelStatus,
  type DspEvent,
  type DspStats,
  SPECTRUM_FFT,
  type VfoSettings,
  ZOOM_FFT,
} from './protocol';

/** Spectra are averaged in power and posted no more often than this, ms (about 60 a second). */
const POST_INTERVAL_MS = 16;
/** Taps of the first conversion's low-pass filter at the wideband rate. */
export const CHANNEL_TAPS = 161;
/** The tuned channel must fit inside this distance of the first conversion's centre, Hz. */
export const COARSE_SPAN_HZ = 110_000;
/** The channel filter is flat to 110 kHz and 1 dB down near 125 kHz: the zoom spectrum is trusted this far out. */
export const ZOOM_USABLE_HALF_HZ = 125_000;

/** Where the core sends what it produces. */
export interface DspOutputs {
  spectrum(e: Extract<DspEvent, { type: 'spectrum' | 'zoom-spectrum' }>): void;
  audio(m: AudioMessage, transfer: Transferable[]): void;
  ack(seq: number): void;
  /** ms since the epoch. */
  epochMs(): number;
  /** A monotonic clock in ms, for timing the work. */
  now(): number;
}

export class DspCore {
  private pipeline_: WasmPipeline | null = null;
  private sampleRateHz_ = 0;
  private centerFrequencyHz_ = 0;

  // ---- wideband spectrum ---------------------------------------------------------------------------------------------
  private readonly acc_ = new Float64Array(SPECTRUM_FFT);
  private readonly zoomAcc_ = new Float64Array(ZOOM_FFT);
  private zoomN_ = 0;
  private zoomPostAt_ = 0;
  private accN_ = 0;
  private lastPostAt_ = 0;
  private spectrumSeq_ = 0;
  private lastSample_ = 0n;
  private expectedNext_: bigint | null = null;

  // ---- channel -------------------------------------------------------------------------------------------------------
  private vfo_: VfoSettings | null = null;
  private channel_: WasmPipeline | null = null;
  private receiver_: ChannelReceiver | null = null;
  private coarseHz_ = 0;
  private recentres_ = 0;
  private channelReason_ = 'No channel selected.';
  private audioSamplesSent_ = 0;
  /** The next audio does not follow the last audio sent (new channel, retune, loss, mode change). */
  private audioBreak_ = true;
  private audioFlowing_ = false;

  // ---- statistics ----------------------------------------------------------------------------------------------------
  private blocks_ = 0;
  private lateBlocks_ = 0;
  private msSum_ = 0;
  private msMax_ = 0;
  private signalMsSum_ = 0;
  private blockSignalMs_ = 0;
  private spectraPosted_ = 0;
  private indexGaps_ = 0;
  private readonly costTotal_ = new CostHistogram();
  private readonly costSpectrum_ = new CostHistogram();
  private readonly costChannel_ = new CostHistogram();
  private readonly costDemod_ = new CostHistogram();

  resetStats(): void {
    this.blocks_ = 0;
    this.lateBlocks_ = 0;
    this.msSum_ = 0;
    this.msMax_ = 0;
    this.signalMsSum_ = 0;
    this.spectraPosted_ = 0;
    this.indexGaps_ = 0;
    this.recentres_ = 0;
    this.audioSamplesSent_ = 0;
    this.costTotal_.reset();
    this.costSpectrum_.reset();
    this.costChannel_.reset();
    this.costDemod_.reset();
  }

  channelStatus(): ChannelStatus {
    return {
      active: this.channel_ !== null && this.receiver_ !== null,
      reason: this.channel_ ? '' : this.channelReason_,
      mode: this.receiver_?.mode ?? this.vfo_?.mode ?? null,
      bandwidthHz: this.receiver_?.bandwidthHz ?? 0,
      coarseHz: this.coarseHz_,
      recentres: this.recentres_,
      powerDbfs: this.receiver_ && this.channel_ ? this.receiver_.channelPowerDbfs : Number.NEGATIVE_INFINITY,
      filterDelayMs: this.receiver_ ? this.receiver_.latencyS * 1000 + ((CHANNEL_TAPS - 1) / 2 / (this.sampleRateHz_ || 1)) * 1000 : 0,
      audioSamplesSent: this.audioSamplesSent_,
    };
  }

  stats(): DspStats {
    return {
      blocks: this.blocks_,
      lateBlocks: this.lateBlocks_,
      msMean: this.blocks_ ? this.msSum_ / this.blocks_ : 0,
      msMax: this.msMax_,
      fractionOfRealTime: this.signalMsSum_ ? this.msSum_ / this.signalMsSum_ : 0,
      blockSignalMs: this.blockSignalMs_,
      total: this.costTotal_.summary(),
      spectrum: this.costSpectrum_.summary(),
      channel: this.costChannel_.summary(),
      demod: this.costDemod_.summary(),
      spectraPosted: this.spectraPosted_,
      indexGaps: this.indexGaps_,
      receiver: this.channelStatus(),
    };
  }

  stopAudio(): void {
    if (this.audioFlowing_) {
      const m: AudioMessage = { type: 'flush' };
      this.out_.audio(m, []);
    }
    this.audioFlowing_ = false;
    this.audioBreak_ = true;
  }

  dropChannel(reason: string): void {
    this.channel_?.dispose();
    this.channel_ = null;
    this.channelReason_ = reason;
    this.stopAudio();
  }

  /** Brings the channel in line with the tuning: fine mixer, mode and bandwidth, and the first conversion if needed. */
  applyVfo(): void {
    if (!this.backend_ || !this.pipeline_ || !this.vfo_ || !this.vfo_.enabled) {
      this.dropChannel(this.vfo_?.enabled === false ? 'Audio is off.' : 'No channel selected.');

      return;
    }
    const decimation = this.sampleRateHz_ / CHANNEL_RATE_HZ;
    if (!Number.isInteger(decimation) || decimation < 1) {
      this.dropChannel(`This sample rate cannot feed the ${CHANNEL_RATE_HZ / 1000} kHz this.channel_.`);

      return;
    }
    const mode: DemodMode = this.vfo_.mode;
    const bandwidthHz = Math.min(this.vfo_.bandwidthHz ?? DEFAULT_BANDWIDTH_HZ[mode], 2 * COARSE_SPAN_HZ);
    const half = channelHalfWidthHz(mode, bandwidthHz);
    if (Math.abs(this.vfo_.frequencyHz - this.centerFrequencyHz_) + half > this.sampleRateHz_ / 2) {
      this.dropChannel('The tuned frequency is outside the band being received.');

      return;
    }
    if (!this.channel_ || Math.abs(this.vfo_.frequencyHz - this.coarseHz_) + half > COARSE_SPAN_HZ) {
      // First use, or the tuning left the span of the first conversion: rebuild it centred on the tuning
      this.channel_?.dispose();
      this.coarseHz_ = this.vfo_.frequencyHz;
      this.channel_ = this.backend_.createPipeline({
        format: 'cs8',
        sampleRateHz: this.sampleRateHz_,
        // Mixing by minus the offset brings the wanted frequency to zero
        mixHz: -(this.coarseHz_ - this.centerFrequencyHz_),
        taps: channelFilterTaps(CHANNEL_TAPS, this.sampleRateHz_, CHANNEL_RATE_HZ),
        decimation,
        fftSize: ZOOM_FFT,
        window: 'hann',
        averages: 1,
        captureDecimated: true,
        maxFrameBytes: 1 << 22,
      });
      this.recentres_++;
      this.zoomAcc_.fill(0);
      this.zoomN_ = 0;
      this.receiver_?.reset();
      this.audioBreak_ = true;
    }
    if (!this.receiver_) {
      this.receiver_ = new ChannelReceiver({ inputRateHz: CHANNEL_RATE_HZ, audioRateHz: AUDIO_RATE_HZ, mode, bandwidthHz, offsetHz: this.vfo_.frequencyHz - this.coarseHz_ });
    } else {
      if (this.receiver_.mode !== mode) {
        this.receiver_.setMode(mode, bandwidthHz);
        this.audioBreak_ = true;
      } else if (this.receiver_.bandwidthHz !== bandwidthHz) {
        this.receiver_.setBandwidthHz(bandwidthHz);
      }
      this.receiver_.setOffsetHz(this.vfo_.frequencyHz - this.coarseHz_);
    }
    this.channelReason_ = '';
  }

  reset(rate: number, centre: number): void {
    this.pipeline_?.dispose();
    this.pipeline_ = null;
    this.channel_?.dispose();
    this.channel_ = null;
    this.sampleRateHz_ = rate;
    this.centerFrequencyHz_ = centre;
    this.acc_.fill(0);
    this.accN_ = 0;
    this.expectedNext_ = null;
    this.audioBreak_ = true;
    if (!this.backend_) {
      return;
    }
    this.pipeline_ = this.backend_.createPipeline({
      format: 'cs8',
      sampleRateHz: rate,
      mixHz: 0,
      taps: [1],
      decimation: 1,
      fftSize: SPECTRUM_FFT,
      window: 'hann',
      averages: 4,
      maxFrameBytes: 1 << 22,
    });
    this.receiver_?.reset();
    this.applyVfo();
  }

  /** Averages the channel stream's spectra and posts them at the display rate: the fine picture for zoomed-in views. */
  private runZoom_(now: number): void {
    if (!this.channel_) {
      return;
    }
    for (const s of this.channel_.drain()) {
      if (s.warmup) {
        continue;
      }
      const d = s.dbfs;
      for (let i = 0; i < ZOOM_FFT; i++) {
        this.zoomAcc_[i] += 10 ** (d[i] / 10);
      }
      this.zoomN_++;
    }
    if (this.zoomN_ > 0 && now - this.zoomPostAt_ >= POST_INTERVAL_MS) {
      const out = new Float32Array(ZOOM_FFT);
      for (let i = 0; i < ZOOM_FFT; i++) {
        out[i] = 10 * Math.log10(this.zoomAcc_[i] / this.zoomN_ + 1e-20);
        this.zoomAcc_[i] = 0;
      }
      this.zoomN_ = 0;
      this.zoomPostAt_ = now;
      this.out_.spectrum({
        type: 'zoom-spectrum',
        dbfs: out,
        centerFrequencyHz: this.coarseHz_,
        sampleRateHz: CHANNEL_RATE_HZ,
        usableHalfHz: ZOOM_USABLE_HALF_HZ,
        atMs: this.out_.epochMs(),
      });
    }
  }

  runSpectrum(bytes: Uint8Array, start: bigint, now: number): void {
    if (!this.pipeline_) {
      return;
    }
    this.pipeline_.process(bytes, start);
    for (const s of this.pipeline_.drain()) {
      if (s.warmup) {
        continue;
      }
      const d = s.dbfs;
      for (let i = 0; i < SPECTRUM_FFT; i++) {
        this.acc_[i] += 10 ** (d[i] / 10);
      }
      this.accN_++;
      this.lastSample_ = s.lastSample;
    }
    if (this.accN_ > 0 && now - this.lastPostAt_ >= POST_INTERVAL_MS) {
      const out = new Float32Array(SPECTRUM_FFT);
      for (let i = 0; i < SPECTRUM_FFT; i++) {
        out[i] = 10 * Math.log10(this.acc_[i] / this.accN_ + 1e-20);
        this.acc_[i] = 0;
      }
      this.accN_ = 0;
      this.lastPostAt_ = now;
      this.spectraPosted_++;
      this.out_.spectrum({
        type: 'spectrum',
        seq: ++this.spectrumSeq_,
        dbfs: out,
        centerFrequencyHz: this.centerFrequencyHz_,
        sampleRateHz: this.sampleRateHz_,
        lastSample: this.lastSample_.toString(),
        atMs: this.out_.epochMs(),
      });
    }
  }

  onBlock(m: Extract<BlockMessage, { type: 'block' }>): void {
    const t0 = this.out_.now();
    const start = BigInt(m.startSample);
    const samples = m.bytes >> 1;
    const brokenHere = m.breaks.some((b) => b.positionKnown);
    if (this.expectedNext_ !== null && start !== this.expectedNext_ && !brokenHere) {
      this.indexGaps_++;
    }
    this.expectedNext_ = start + BigInt(samples);
    const bytes = new Uint8Array(m.buffer, m.byteOffset, m.bytes & ~1);
    if (brokenHere) {
      // The stream is broken immediately before this block: nothing may be averaged or filtered across the break.
      // A break the radio reported after the fact (position unknown) is recorded by the page and changes nothing here:
      // the audio it damaged has already been played.
      this.acc_.fill(0);
      this.accN_ = 0;
      this.receiver_?.reset();
      this.audioBreak_ = true;
    }
    this.runSpectrum(bytes, start, t0);
    const t1 = this.out_.now();
    let t2 = t1;
    let t3 = t1;
    if (this.channel_ && this.receiver_) {
      this.channel_.process(bytes, start);
      this.runZoom_(t0);
      const iq = this.channel_.takeDecimated();
      t2 = this.out_.now();
      const audio = this.receiver_.process(iq);
      t3 = this.out_.now();
      if (audio.length > 0) {
        const copy = audio.slice();
        const msg: AudioMessage = {
          type: 'audio',
          samples: copy,
          rateHz: AUDIO_RATE_HZ,
          arrivedAtMs: m.arrivedAtMs,
          blockMs: (samples / this.sampleRateHz_) * 1000,
          afterBreak: this.audioBreak_,
        };
        this.out_.audio(msg, [copy.buffer]);
        this.audioSamplesSent_ += copy.length;
        this.audioBreak_ = false;
        this.audioFlowing_ = true;
      }
    }
    this.out_.ack(m.seq);
    const t4 = this.out_.now();
    const ms = t4 - t0;
    this.blockSignalMs_ = this.sampleRateHz_ ? (samples / this.sampleRateHz_) * 1000 : 0;
    this.blocks_++;
    this.msSum_ += ms;
    this.signalMsSum_ += this.blockSignalMs_;
    if (ms > this.msMax_) {
      this.msMax_ = ms;
    }
    if (this.blockSignalMs_ > 0 && ms > this.blockSignalMs_) {
      this.lateBlocks_++;
    }
    this.costTotal_.add(ms);
    this.costSpectrum_.add(t1 - t0);
    this.costChannel_.add(t2 - t1);
    this.costDemod_.add(t3 - t2);
  }

  constructor(
    private readonly backend_: WasmBackend,
    private readonly out_: DspOutputs
  ) {}

  setVfo(v: VfoSettings | null): void {
    this.vfo_ = v;
    this.applyVfo();
  }

  /** The audio sink changed or went away: whatever comes next does not follow what was sent before. */
  audioSinkChanged(): void {
    this.stopAudio();
  }

  handle(b: BlockMessage): void {
    if (b.type === 'reset') {
      if (b.newSession) {
        this.resetStats();
      }
      this.reset(b.sampleRateHz, b.centerFrequencyHz);
    } else if (b.type === 'end') {
      this.stopAudio();
    } else {
      this.onBlock(b);
    }
  }

  get blocksProcessed(): number {
    return this.blocks_;
  }

  dispose(): void {
    this.pipeline_?.dispose();
    this.channel_?.dispose();
    this.pipeline_ = null;
    this.channel_ = null;
  }
}
