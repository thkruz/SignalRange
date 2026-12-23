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
import { FmAudioSource, FmToneSource, GaussianNoiseSource } from '@rftk/signal-synth';
import { CostHistogram, channelFilterTaps, channelHalfWidthHz, channelNoiseDbfs, preemphasisPeak, SquelchGate, squelchThresholdDb } from './engine-math';
import {
  AUDIO_RATE_HZ,
  type AudioMessage,
  type BlockMessage,
  CHANNEL_RATE_HZ,
  type ChannelStatus,
  COARSE_SPAN_HZ,
  DEFAULT_SCENE,
  type DspEvent,
  type DspStats,
  SCENE_AUDIO_BANDWIDTH_HZ,
  SCENE_AUDIO_DEVIATION_HZ,
  SCENE_AUDIO_MAX_SECONDS,
  SCENE_AUDIO_RATE_HZ,
  type SceneAudioCommand,
  type SceneSettings,
  type SceneStatus,
  SPECTRUM_FFT,
  type VfoSettings,
  ZOOM_FFT,
} from './protocol';
import { CU8_OFFSET, CU8_SCALE, convertToFloat, type WireFormat } from './radio-kinds';
import { HYBRID_LEVEL_CALIBRATED, hybridDbfs, hybridLevelNote, hybridSceneScale, resolveHybridGain } from './sim/hybrid-level';
import type { ProgrammeTracks } from './sim/sim-programme';
import { SceneRenderer, tellsFor } from './sim/sim-scene';

/** Spectra are averaged in power and posted no more often than this, ms (about 60 a second). */
const POST_INTERVAL_MS = 16;
/** Taps of the first conversion's low-pass filter at the wideband rate. */
export const CHANNEL_TAPS = 161;
export { COARSE_SPAN_HZ };

/** A simulated station must fit inside this fraction of the sampled band. */
const SCENE_USABLE_FRACTION = 0.98;
/** The radio's noise floor is re-measured on every this-many spectra (about twice a second). */
const FLOOR_EVERY_POSTS = 30;
/**
 * Simulated front-end noise when the radio's contribution is off. Its level follows the floor last measured from the
 * radio's own samples; before any measurement it is this, dB relative to full scale over the whole sampled band
 * (measured on the HackRF at 8 MS/s with the amplifier off: about -49).
 */
const SIM_NOISE_DEFAULT_DBFS = -49;
/**
 * Programme audio is scaled so that its peak deviation, after pre-emphasis (which can raise a clip's peak several times
 * above nominal), is at most this multiple of the nominal 75 kHz deviation: 90 kHz, which a 200 kHz receiver filter
 * passes. A clip whose peak is already lower is not touched. The band limit is applied on top; see applyScene_.
 */
const AUDIO_PEAK_HEADROOM = 1.2;
/** Status reason for a clip whose deviation was scaled down to the peak limit. */
const AUDIO_LIMITED_REASON = `Audio peaks limited to ${(SCENE_AUDIO_DEVIATION_HZ * AUDIO_PEAK_HEADROOM) / 1000} kHz deviation`;
/** Status reason for a clip that also had to be scaled to fit the sampled band. */
const AUDIO_BAND_LIMITED_REASON = 'Audio peaks limited to fit the band';
/** Pre-emphasis gain of the simulated station: 75 microseconds times the audio rate. */
const PREEMPHASIS_C = 75e-6 * SCENE_AUDIO_RATE_HZ;
/** The radio's baseband filter attenuates the outer bins: the floor is read from the central part of the band only. */
const FLOOR_CENTRAL_FRACTION = 0.75;
/** A held clip. `unit` is its peak pre-emphasised amplitude (peak deviation per Hz of nominal deviation), found once. */
interface SceneClip {
  samples: Float32Array | null;
  label: string;
  seconds: number;
  cut: boolean;
  reason: string;
  rev: number;
  unit: number | null;
}
/** Fixed seed of the simulated front-end noise: the noise is a function of (seed, sample index) alone. */
const SIM_NOISE_SEED = 20_240_601;
/** Seed of the simulated stations' per-station tells (frequency error, wobble) in hybrid mode: fixed, so a session is repeatable. */
const HYBRID_SCENE_SEED = 20_261_217;
/** Noise bandwidth of the Hann window, in bins: turns a per-bin floor into total noise power. */
const HANN_NOISE_BINS = 1.5;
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
  /** How the radio's bytes are laid out; the HackRF's are signed, the RTL-SDR's unsigned. */
  private wireFormat_: WireFormat = 'cs8';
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
  private readonly squelch_ = new SquelchGate();
  /** The frequency and mode the squelch gate was last decided for: a change of either closes the gate's hang. */
  private tunedHz_ = Number.NaN;
  private tunedMode_: DemodMode | null = null;
  private squelchThresholdDbfs_: number | null = null;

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
  private readonly costCompose_ = new CostHistogram();

  // Scene: the composite stream is the radio's samples as floats plus every enabled simulated station
  private scene_: SceneSettings = DEFAULT_SCENE;
  private readonly sources_ = new Map<string, { source: FmToneSource | FmAudioSource; key: string; audio: boolean }>();
  /** Programme audio by station id, kept across scene updates, retunes and resets. Invalid audio is kept as its reason only. */
  private readonly sceneAudio_ = new Map<string, SceneClip>();
  private audioRev_ = 0;
  private readonly sceneReasons_ = new Map<string, string>();
  /** Stations whose audio deviation was scaled down, with the reason shown. */
  private readonly audioLimited_ = new Map<string, string>();
  private composite_ = new Float32Array(0);
  /** Hybrid mode: stations from the simulated radio's generator, rendered at the antenna port, scaled by the tuner gain. */
  private tracks_: ProgrammeTracks | null = null;
  private virtual_: { key: string; renderer: SceneRenderer; terms: Record<string, number> | null } | null = null;
  private virtualBuf_ = new Float32Array(0);
  private readonly noise_ = new GaussianNoiseSource({ seed: SIM_NOISE_SEED, powerDbfs: SIM_NOISE_DEFAULT_DBFS, method: 'fast' });
  /** Noise floor of the radio's own stream over the whole sampled band, dBFS: from the median spectrum bin, radio on. */
  private floorDbfs_ = SIM_NOISE_DEFAULT_DBFS;
  private floorPosts_ = 0;
  /** False until the first measurement of a session: that one is taken as it is, later ones are smoothed. */
  private floorMeasured_ = false;
  private readonly floorScratch_ = new Float32Array(SPECTRUM_FFT);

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
    this.costCompose_.reset();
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
      squelchOpen: this.squelch_.open || this.squelchThresholdDbfs_ === null,
      squelchThresholdDbfs: this.squelchThresholdDbfs_,
      noiseDbfs: this.channelNoise_(),
      noiseMeasured: this.floorKnown_(),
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
      compose: this.costCompose_.summary(),
      spectrum: this.costSpectrum_.summary(),
      channel: this.costChannel_.summary(),
      demod: this.costDemod_.summary(),
      spectraPosted: this.spectraPosted_,
      indexGaps: this.indexGaps_,
      receiver: this.channelStatus(),
      scene: this.sceneStatus_(),
    };
  }

  private flushAudio_(): void {
    if (this.audioFlowing_) {
      const m: AudioMessage = { type: 'flush' };
      this.out_.audio(m, []);
    }
    this.audioFlowing_ = false;
    this.audioBreak_ = true;
  }

  stopAudio(): void {
    this.flushAudio_();
    this.squelch_.reset();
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
      this.dropChannel(`This sample rate cannot feed the ${CHANNEL_RATE_HZ / 1000} kHz channel.`);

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
        format: 'cf32',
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
      this.squelch_.reset();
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
    if (this.tunedHz_ !== this.vfo_.frequencyHz || this.tunedMode_ !== mode) {
      // Tuned to another frequency (within the span or not) or another mode: the hang time of the last channel must not
      // let the new channel's noise through
      this.squelch_.reset();
      this.tunedHz_ = this.vfo_.frequencyHz;
      this.tunedMode_ = mode;
    }
    this.channelReason_ = '';
  }

  reset(rate: number, centre: number, format: WireFormat = 'cs8'): void {
    this.wireFormat_ = format;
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
    this.squelch_.reset();
    if (!this.backend_) {
      return;
    }
    this.pipeline_ = this.backend_.createPipeline({
      format: 'cf32',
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
      if (this.scene_.hardwareEnabled && this.floorPosts_++ % FLOOR_EVERY_POSTS === 0) {
        // The lower-quartile bin of the central 75 percent of the band (the radio's baseband filter attenuates the outer
        // bins) is noise unless three quarters of that is signal (a crowded broadcast band can be more than half
        // signal, which would capture a median). Per-bin noise times the bin count, over the window's noise bandwidth,
        // is the total noise power
        // The spectrum starts at the centre frequency (bin 0) and ends with the negative frequencies, so the outer quarter of
        // the band is the middle of the array: the central part is its first and last bins
        const cut = Math.floor((SPECTRUM_FFT * (1 - FLOOR_CENTRAL_FRACTION)) / 2);
        const half = SPECTRUM_FFT / 2 - cut;
        const central = this.floorScratch_.subarray(0, 2 * half);
        central.set(out.subarray(0, half));
        central.set(out.subarray(SPECTRUM_FFT - half), half);
        central.sort();
        const median = central[central.length >> 2];
        if (Number.isFinite(median) && median > -150) {
          const total = median + 10 * Math.log10(SPECTRUM_FFT / HANN_NOISE_BINS);
          this.floorDbfs_ = this.floorMeasured_ ? this.floorDbfs_ + 0.2 * (total - this.floorDbfs_) : total;
          this.floorMeasured_ = true;
        }
      }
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
    const raw = new Uint8Array(m.buffer, m.byteOffset, m.bytes & ~1);
    if (brokenHere) {
      // The stream is broken immediately before this block: nothing may be averaged or filtered across the break.
      // A break the radio reported after the fact (position unknown) is recorded by the page and changes nothing here:
      // the audio it damaged has already been played.
      this.acc_.fill(0);
      this.accN_ = 0;
      this.receiver_?.reset();
      this.audioBreak_ = true;
    }
    const bytes = this.compose_(raw, start);
    const tc = this.out_.now();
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
      this.applySquelch_(audio, (samples / this.sampleRateHz_) * 1000);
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
        if (this.vfo_?.muted) {
          this.flushAudio_();
        } else {
          this.out_.audio(msg, [copy.buffer]);
          this.audioSamplesSent_ += copy.length;
          this.audioBreak_ = false;
          this.audioFlowing_ = true;
        }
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
    this.costCompose_.add(tc - t0);
    this.costSpectrum_.add(t1 - tc);
    this.costChannel_.add(t2 - t1);
    this.costDemod_.add(t3 - t2);
  }

  constructor(
    private readonly backend_: WasmBackend,
    private readonly out_: DspOutputs
  ) {}

  /** Sets who contributes to the stream. Takes effect at the next block; nothing is restarted. */
  setScene(scene: SceneSettings): void {
    this.scene_ = scene;
    this.applyScene_();
  }

  /** Programme material for `SceneSettings.virtualStations` (built from one clip by the page). */
  setSceneProgramme(tracks: ProgrammeTracks): void {
    this.tracks_ = tracks;
    this.virtual_ = null;
    this.applyScene_();
  }

  /** Stream level of a station now, dBFS: from its dBm and the tuner gain when the scene has a front end, else its fixed level. */
  private levelDbfsOf_(t: { levelDbfs: number; levelDbm?: number }): number {
    const fe = this.scene_.frontEnd;

    return fe && t.levelDbm !== undefined && Number.isFinite(t.levelDbm) ? hybridDbfs(t.levelDbm, fe.tunerGainDb, this.centerFrequencyHz_) : t.levelDbfs;
  }

  /** The renderer for the scene's virtual stations, rebuilt when they or the programme change; null when there are none to render. */
  private virtualRenderer_(): SceneRenderer | null {
    const list = this.scene_.virtualStations;
    if (!this.scene_.frontEnd || !list || list.length === 0 || !this.tracks_ || this.sampleRateHz_ <= 0) {
      this.virtual_ = null;

      return null;
    }
    const key = JSON.stringify(list);
    if (this.virtual_?.key !== key) {
      const renderer = new SceneRenderer(list, this.tracks_, HYBRID_SCENE_SEED);
      renderer.prepare(this.sampleRateHz_);
      this.virtual_ = { key, renderer, terms: null };
    }
    // The bench's per-station gain table: the same term the simulated radio applies, ramped by the renderer, and left out of
    // the key above so a bench change never rebuilds the stations
    const terms = this.scene_.antenna?.stationTermsDb ?? null;
    if (terms && this.virtual_.terms !== terms) {
      this.virtual_.renderer.setStationTerms(terms);
      this.virtual_.terms = terms;
    }

    return this.virtual_.renderer;
  }
  /**
   * Loads, replaces or removes a station's programme audio. Never throws: audio that cannot be used leaves the station
   * on its tone and the status says why.
   */
  setSceneAudio(cmd: SceneAudioCommand): void {
    try {
      // The old clip and its source go first, so a replacement never has both in memory
      this.sceneAudio_.delete(cmd.id);
      this.sources_.delete(cmd.id);
      this.audioLimited_.delete(cmd.id);
      if ('audioRateHz' in cmd) {
        this.sceneAudio_.set(cmd.id, this.checkAudio_(cmd.samples, cmd.audioRateHz, cmd.label));
      }
    } catch (e) {
      this.sceneAudio_.set(cmd.id, {
        samples: null,
        label: '',
        seconds: 0,
        cut: false,
        reason: `Audio refused: ${e instanceof Error ? e.message : String(e)}`,
        rev: ++this.audioRev_,
        unit: null,
      });
    }
    this.applyScene_();
  }

  /**
   * Takes the clip over: the core keeps the caller's array itself (clamped to full scale in place, not copied), so the
   * caller must not reuse it. A clip over the cap is copied once, so that the part cut off is not held.
   *
   * Memory for a 120 s clip (5.76 million samples, 23 MB): the core holds that one array (23 MB) and the modulator holds
   * its own copy and phase tables (16 bytes a sample, 92 MB): 115 MB held. Building the source adds nothing beyond that
   * (it is built after the old one is released), so the peak is 115 MB too, where the first version held 140 MB (the
   * worker also kept the transferred array, and the core copied it) and peaked near 230 MB (a second source to read the
   * peak). The worker keeps no copy once the core has the clip.
   */
  private checkAudio_(samples: unknown, audioRateHz: number, label: string): SceneClip {
    const bad = (reason: string): SceneClip => ({ samples: null, label: String(label ?? ''), seconds: 0, cut: false, reason, rev: ++this.audioRev_, unit: null });
    if (!(samples instanceof Float32Array)) {
      return bad('The audio is not a block of samples.');
    }
    if (audioRateHz !== SCENE_AUDIO_RATE_HZ) {
      return bad(`The audio is at ${String(audioRateHz)} Hz; ${SCENE_AUDIO_RATE_HZ} Hz is needed.`);
    }
    if (samples.length === 0) {
      return bad('The audio is empty.');
    }
    const cap = SCENE_AUDIO_MAX_SECONDS * SCENE_AUDIO_RATE_HZ;
    const cut = samples.length > cap;
    const own = cut ? samples.slice(0, cap) : samples;
    for (let i = 0; i < own.length; i++) {
      const v = own[i] as number;
      if (!Number.isFinite(v)) {
        return bad('The audio holds values that are not numbers.');
      }
      // The source expects [-1, 1]
      if (v > 1 || v < -1) {
        own[i] = v > 1 ? 1 : -1;
      }
    }

    return {
      samples: own,
      label: String(label ?? ''),
      seconds: own.length / SCENE_AUDIO_RATE_HZ,
      cut,
      reason: cut ? `Cut to the first ${SCENE_AUDIO_MAX_SECONDS} seconds.` : '',
      rev: ++this.audioRev_,
      unit: null,
    };
  }

  /** Places each simulated station at its offset from the current centre; called when the scene or the centre changes. */
  private applyScene_(): void {
    const fs = this.sampleRateHz_;
    const seen = new Set<string>();
    this.sceneReasons_.clear();
    this.audioLimited_.clear();
    for (const t of this.scene_.transmitters) {
      seen.add(t.id);
      if (!t.enabled) {
        this.sceneReasons_.set(t.id, 'Switched off.');
        continue;
      }
      if (!fs) {
        this.sceneReasons_.set(t.id, 'The receiver is not running.');
        continue;
      }
      // Checked here so that a bad value leaves one station off the air and never stops the receiver
      if (![t.frequencyHz, t.levelDbfs, t.deviationHz, t.toneHz].every(Number.isFinite) || t.deviationHz < 0 || t.frequencyHz <= 0) {
        this.sceneReasons_.set(t.id, 'Its settings are not valid.');
        continue;
      }
      // With a front end behind the stream the station carries the simulated radio's frequency error, so it sits off-grid like a real one
      const errorHz = this.scene_.frontEnd ? tellsFor(HYBRID_SCENE_SEED, this.scene_.transmitters.indexOf(t)).carrierOffsetHz : 0;
      const offsetHz = Math.round(t.frequencyHz + errorHz - this.centerFrequencyHz_);
      const toneHz = Math.max(1, Math.round(t.toneHz));
      const clip = this.sceneAudio_.get(t.id);
      const withAudio = clip?.samples != null && fs >= 2 * SCENE_AUDIO_RATE_HZ;
      const modHz = withAudio ? SCENE_AUDIO_BANDWIDTH_HZ : toneHz;
      const usableHalfHz = (fs / 2) * SCENE_USABLE_FRACTION;
      let audioDevHz = SCENE_AUDIO_DEVIATION_HZ;
      let devHz = t.deviationHz;
      let unit = 1;
      if (withAudio) {
        // Peak deviation of the clip after pre-emphasis, at the nominal 75 kHz (found once per clip, from the samples alone).
        // Rule: the peak is scaled down to at most 75 kHz times AUDIO_PEAK_HEADROOM, whatever the band; then, if even that
        // would not fit the sampled band at the band centre, to what the band can hold. The status says which.
        clip.unit ??= preemphasisPeak(clip.samples as Float32Array, PREEMPHASIS_C);
        unit = clip.unit;
        const peakHz = unit * SCENE_AUDIO_DEVIATION_HZ;
        let target = peakHz;
        let why = '';
        const limitHz = SCENE_AUDIO_DEVIATION_HZ * AUDIO_PEAK_HEADROOM;
        if (target > limitHz) {
          target = limitHz;
          why = AUDIO_LIMITED_REASON;
        }
        if (target > usableHalfHz - modHz) {
          target = usableHalfHz - modHz;
          why = AUDIO_BAND_LIMITED_REASON;
        }
        if (why && target > 0 && peakHz > 0) {
          audioDevHz = SCENE_AUDIO_DEVIATION_HZ * (target / peakHz);
          this.audioLimited_.set(t.id, why);
        }
        devHz = unit * audioDevHz;
      }
      // Carson's rule: the station must lie wholly inside the sampled band, or it would fold back into it
      if (Math.abs(offsetHz) + devHz + modHz > usableHalfHz) {
        this.sceneReasons_.set(t.id, 'Outside the band being received.');
        continue;
      }
      const amplitude = 10 ** (this.levelDbfsOf_(t) / 20);
      const key = withAudio ? `${fs}|audio|${clip.rev}|${audioDevHz}` : `${fs}|${t.deviationHz}|${toneHz}`;
      const have = this.sources_.get(t.id);
      if (have && have.key === key) {
        have.source.setOffsetHz(offsetHz);
        have.source.setAmplitude(amplitude);
      } else {
        // Release the old source before building the new one
        this.sources_.delete(t.id);
        try {
          if (withAudio) {
            const source = new FmAudioSource({
              sampleRateHz: fs,
              offsetHz,
              deviationHz: audioDevHz,
              amplitude,
              audioRateHz: SCENE_AUDIO_RATE_HZ,
              preemphasisS: 75e-6,
            });
            // Audio sample 0 at scene sample 0, looped: the position is a function of the absolute index alone
            source.setAudio(clip.samples as Float32Array, 0n, true);
            this.sources_.set(t.id, { key, source, audio: true });
          } else {
            this.sources_.set(t.id, { key, audio: false, source: new FmToneSource({ sampleRateHz: fs, offsetHz, deviationHz: t.deviationHz, toneHz, amplitude }) });
          }
        } catch (e) {
          if (withAudio && clip) {
            this.sceneAudio_.set(t.id, { ...clip, samples: null, seconds: 0, cut: false, reason: `The audio could not be used: ${e instanceof Error ? e.message : String(e)}` });
            try {
              this.sources_.set(t.id, {
                key: `${fs}|${t.deviationHz}|${toneHz}`,
                audio: false,
                source: new FmToneSource({ sampleRateHz: fs, offsetHz, deviationHz: t.deviationHz, toneHz, amplitude }),
              });
              continue;
            } catch {
              // falls through to the reason below
            }
          }
          this.sceneReasons_.set(t.id, `Its settings are not valid: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    for (const id of [...this.sources_.keys()]) {
      if (!seen.has(id) || this.sceneReasons_.has(id)) {
        this.sources_.delete(id);
        this.audioLimited_.delete(id);
      }
    }
    this.virtualRenderer_();
  }

  private audioStatus_(id: string): SceneStatus['transmitters'][number]['audio'] {
    const a = this.sceneAudio_.get(id);
    if (!a) {
      return null;
    }
    const held = this.sources_.get(id);
    const loaded = held?.audio === true;

    return {
      loaded,
      label: a.label,
      seconds: a.seconds,
      cut: a.cut,
      reason: loaded ? (this.audioLimited_.get(id) ?? a.reason) : a.reason,
      // What the modulator will actually deviate at the clip's loudest instant (0 while the audio is not on the air)
      peakDeviationHz: loaded && held && 'peakDeviationHz' in held.source ? held.source.peakDeviationHz : 0,
    };
  }

  private sceneStatus_(): SceneStatus {
    const fe = this.scene_.frontEnd;
    const g = fe ? resolveHybridGain(fe.tunerGainDb) : null;
    const virtual = this.scene_.virtualStations ?? [];
    const virtualOn = this.virtual_ !== null && fe !== undefined;

    const realDb = this.scene_.antenna?.realSamplesDb;

    return {
      hardwareEnabled: this.scene_.hardwareEnabled,
      ...(realDb !== undefined && Number.isFinite(realDb)
        ? {
            antennaNote: `antenna model on: the real radio's samples are attenuated by ${Math.abs(Math.min(0, realDb)).toFixed(1)} dB for the feed line, adapters, connections and mismatch compared with the default bench (attenuation only, no direction or polarisation)`,
          }
        : {}),
      ...(fe && g
        ? { levelModel: { gainDb: g.gainDb, gainAssumed: g.assumed, calibrated: HYBRID_LEVEL_CALIBRATED, note: hybridLevelNote(fe.tunerGainDb, this.centerFrequencyHz_) } }
        : {}),
      transmitters: [
        ...virtual.map((v) => ({
          id: v.id,
          enabled: true,
          rendering: virtualOn && Math.abs(v.frequencyHz - this.centerFrequencyHz_) <= this.sampleRateHz_ / 2,
          reason: !fe ? 'No RTL-SDR front end behind the stream.' : !this.tracks_ ? 'No programme material loaded.' : '',
          frequencyHz: v.frequencyHz,
          levelDbfs: fe ? hybridDbfs(v.levelDbm, fe.tunerGainDb, this.centerFrequencyHz_) : Number.NEGATIVE_INFINITY,
          levelDbm: v.levelDbm,
          audio: null,
        })),
        ...this.scene_.transmitters.map((t) => ({
          id: t.id,
          enabled: t.enabled,
          rendering: this.sources_.has(t.id),
          reason: this.sceneReasons_.get(t.id) ?? '',
          frequencyHz: t.frequencyHz,
          levelDbfs: this.levelDbfsOf_(t),
          ...(t.levelDbm !== undefined && fe ? { levelDbm: t.levelDbm } : {}),
          audio: this.audioStatus_(t.id),
        })),
      ],
    };
  }

  /**
   * Linear factor on the real radio's samples from the opt-in antenna model, at most 1: the scene's `realSamplesDb` is
   * clamped to 0 dB or below here as well, so this path can never add digital gain.
   */
  private realSampleFactor_(): number {
    const db = this.scene_.antenna?.realSamplesDb;

    return db === undefined || !Number.isFinite(db) ? 1 : 10 ** (Math.min(0, db) / 20);
  }

  /**
   * Builds the composite stream for one block: the radio's 8-bit samples as full-scale floats (or simulated front-end
   * noise when the radio's contribution is off) plus each simulated station at its place in scene time.
   */
  private compose_(bytes: Uint8Array, start: bigint): Uint8Array {
    const n = bytes.length;
    if (this.composite_.length !== n) {
      this.composite_ = new Float32Array(n);
    }
    const out = this.composite_;
    if (this.scene_.hardwareEnabled) {
      convertToFloat(this.wireFormat_, bytes, out);
      // Opt-in antenna model on the real radio's samples: attenuation only (the factor is at most 1)
      const k = this.realSampleFactor_();
      if (k < 1) {
        for (let i = 0; i < n; i++) {
          out[i] *= k;
        }
      }
    } else {
      // Counter-based Gaussian noise: a function of (seed, absolute sample index), so it too follows scene time
      this.noise_.setPowerDbfs(this.floorDbfs_);
      this.noise_.fill(out, start);
    }
    for (const { source } of this.sources_.values()) {
      source.addTo(out, start);
    }
    const virtual = this.virtualRenderer_();
    if (virtual && this.sampleRateHz_ > 0) {
      // Antenna-port amplitude (1.0 = SCENE_FULL_SCALE_DBM), then the tuner gain's scale: no noise, spike or quantiser, the radio has its own
      if (this.virtualBuf_.length !== n) {
        this.virtualBuf_ = new Float32Array(n);
      }
      const buf = this.virtualBuf_;
      buf.fill(0);
      virtual.render(buf, n >> 1, Number(start), this.centerFrequencyHz_, this.sampleRateHz_);
      const k = hybridSceneScale(this.scene_.frontEnd?.tunerGainDb ?? 'auto', this.centerFrequencyHz_);
      for (let i = 0; i < n; i++) {
        out[i] += (buf[i] as number) * k;
      }
    }
    if (this.scene_.frontEnd && (this.sources_.size > 0 || virtual)) {
      // The sum goes through the radio's 8-bit range: saturate, never wrap
      const lo = (0 - CU8_OFFSET) * CU8_SCALE;
      const hi = (255 - CU8_OFFSET) * CU8_SCALE;
      for (let i = 0; i < n; i++) {
        const v = out[i] as number;
        out[i] = v < lo ? lo : v > hi ? hi : v;
      }
    }

    return new Uint8Array(out.buffer, out.byteOffset, n * 4);
  }

  setVfo(v: VfoSettings | null): void {
    this.vfo_ = v;
    this.applyVfo();
  }

  /**
   * Squelch on this block's audio, in place. The audio keeps its length and timing: a closed gate sends exact zeros,
   * so the page's elastic buffer neither starves nor counts an underrun, and its worklet needs no change. Open and
   * close are 5 ms gain ramps (SquelchGate), so there is no click.
   * Level compared: channel power over the channel's share of the sampled band's noise floor. `floorDbfs_` is total
   * noise over the whole sampled band (sampleRateHz wide), so the channel's noise is floorDbfs_ + 10 log10(bandwidth / sampleRate).
   */
  /** Noise in the channel, dBFS: the one figure the squelch and the status share. Null until the floor is measured. */
  private channelNoise_(): number | null {
    const receiver = this.receiver_;
    if (!receiver) return null;

    return channelNoiseDbfs(this.floorDbfs_, receiver.bandwidthHz, this.sampleRateHz_);
  }

  /**
   * Whether the floor in use is a real figure: measured from the radio's samples, or, with the radio's contribution
   * switched off, the exact level of the stand-in noise (which is generated at `floorDbfs_`). False only while a floor
   * has yet to be measured: `floorDbfs_` is then the default, and the squelch stays open.
   */
  private floorKnown_(): boolean {
    return this.floorMeasured_ || !this.scene_.hardwareEnabled;
  }

  private applySquelch_(audio: Float32Array, blockMs: number): void {
    const receiver = this.receiver_;
    // The slider has 10 steps: a hostile value is clamped here, not trusted
    const raw = this.vfo_?.squelch ?? 0;
    const step = Number.isFinite(raw) ? Math.min(10, Math.max(0, raw)) : 0;
    const thresholdDb = squelchThresholdDb(step);
    if (!receiver || thresholdDb <= 0 || !this.floorKnown_()) {
      // Until a floor is measured the gate stays open (the status says noiseMeasured: false)
      this.squelchThresholdDbfs_ = null;
      this.squelch_.update(0, 0, blockMs);
      return;
    }
    const noise = channelNoiseDbfs(this.floorDbfs_, receiver.bandwidthHz, this.sampleRateHz_);
    this.squelchThresholdDbfs_ = noise + thresholdDb;
    const power = receiver.channelPowerDbfs;
    this.squelch_.update(Number.isFinite(power) ? power - noise : Number.NEGATIVE_INFINITY, thresholdDb, blockMs);
    this.squelch_.applyGain(audio, AUDIO_RATE_HZ);
  }

  /** The audio sink changed or went away: whatever comes next does not follow what was sent before. */
  audioSinkChanged(): void {
    this.stopAudio();
  }

  handle(b: BlockMessage): void {
    if (b.type === 'reset') {
      if (b.newSession) {
        this.resetStats();
        // A new session may be another source with another floor
        this.floorPosts_ = 0;
        this.floorMeasured_ = false;
        this.floorDbfs_ = SIM_NOISE_DEFAULT_DBFS;
      }
      this.reset(b.sampleRateHz, b.centerFrequencyHz, b.format ?? 'cs8');
      this.applyScene_();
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
