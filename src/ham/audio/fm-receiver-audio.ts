/**
 * @file Main-thread wrapper around the fm-receiver AudioWorklet.
 *
 * - start() must be called from a user gesture (click/keydown); it creates or
 *   resumes the AudioContext synchronously before any await.
 * - Only one receiver plays at a time: starting a new one disposes the old.
 * - Volume follows AudioPreferences (master x channel) times the radio's own
 *   volume knob; mute and pause ramp the audio out on the audio thread.
 * - Captions: currentCaption() / onCaption() give the phrase at the playback
 *   position the worklet reports every 50 ms.
 *
 * Loading the worklet: by default the module URL comes from
 * `new URL('./fm-receiver.worklet.ts', import.meta.url)` passed straight to
 * `context.audioWorklet.addModule(...)`. The bundler must treat that call as a
 * worker entry (rspack: module.parser.javascript.worker includes
 * '*context.audioWorklet.addModule()'). Pass `workletUrl` to override (tests,
 * the standalone prototype).
 */
import { AudioPreferences, type VolumeChannel } from '@app/sound/audio-preferences';
import type { CaptionCue, CaptionTrack } from './caption-track';
import { type FmModulation, type FmModulationOptions, type FmReceiverOptions, type FmReceiverParams, type FmReceiverStatus, prepareFmModulation } from './fm-receiver-core';
import { FM_RECEIVER_PROCESSOR_NAME, type FmFromWorkletMessage, type FmStatusMessage, type FmToWorkletMessage } from './fm-receiver-messages';
import { createReceiverContext, FM_IQ_SAMPLE_RATE } from './receiver-context';

/** Volume source; AudioPreferences satisfies it. */
export interface VolumeSource {
  volume(channel: Exclude<VolumeChannel, 'master'>): number;
  onChange(listener: () => void): () => void;
}

export interface FmReceiverAudioOptions {
  /** Existing context to use (kept open on dispose). Default: a new one, closed on dispose. */
  context?: AudioContext;
  /** Node to connect to. Default: context.destination. */
  destination?: AudioNode;
  /** Override the worklet module URL. */
  workletUrl?: string | URL;
  captions?: CaptionTrack;
  modulation?: FmModulationOptions;
  receiver?: FmReceiverOptions;
  /** Settings service for master/channel volume. Default: AudioPreferences, 'voice' channel. */
  volumeSource?: VolumeSource | null;
  volumeChannel?: Exclude<VolumeChannel, 'master'>;
}

export interface SpeechSource {
  samples: Float32Array;
  sampleRate: number;
}

/** IQ (and audio) rate the receiver runs at when it creates its own context. */
export { FM_IQ_SAMPLE_RATE };

const loadedContexts_ = new WeakMap<BaseAudioContext, Promise<void>>();

export class FmReceiverAudio {
  private static active_: FmReceiverAudio | null = null;

  private readonly ctx_: AudioContext;
  private readonly ownsContext_: boolean;
  private node_: AudioWorkletNode | null = null;
  private params_: Partial<FmReceiverParams>;
  private muted_ = false;
  private disposed_ = false;
  private status_: FmReceiverStatus | null = null;
  private cpu_ = { mean: 0, max: 0 };
  private cue_: CaptionCue | null = null;
  private readonly captions_: CaptionTrack | null;
  private readonly captionListeners_ = new Set<(cue: CaptionCue | null) => void>();
  private readonly volumeSource_: VolumeSource | null;
  private readonly volumeChannel_: Exclude<VolumeChannel, 'master'>;
  private unsubscribeVolume_: (() => void) | null = null;
  private passageS_ = 0;
  private cycleS_ = 0;

  private constructor(ctx: AudioContext, ownsContext: boolean, params: Partial<FmReceiverParams>, options: FmReceiverAudioOptions) {
    this.ctx_ = ctx;
    this.ownsContext_ = ownsContext;
    this.params_ = { ...params };
    this.captions_ = options.captions ?? null;
    this.volumeSource_ = options.volumeSource === undefined ? AudioPreferences.getInstance() : options.volumeSource;
    this.volumeChannel_ = options.volumeChannel ?? 'voice';
  }

  /** The receiver currently playing, if any. */
  static get active(): FmReceiverAudio | null {
    return FmReceiverAudio.active_;
  }

  /**
   * Starts receiver audio. Call from a user-gesture handler. Disposes any
   * receiver already playing, so audio never doubles up.
   */
  static async start(source: SpeechSource | FmModulation, params: Partial<FmReceiverParams> = {}, options: FmReceiverAudioOptions = {}): Promise<FmReceiverAudio> {
    FmReceiverAudio.active_?.dispose();
    const ownsContext = !options.context;
    // 48 kHz complex IQ covers +-24 kHz; the browser resamples to the device rate.
    const ctx = options.context ?? createReceiverContext();
    if (!ctx) {
      throw new Error('Web Audio is not available');
    }
    // Resume inside the gesture, before any await.
    const resumed = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
    const self = new FmReceiverAudio(ctx, ownsContext, params, options);
    FmReceiverAudio.active_ = self;
    try {
      await resumed;
      await FmReceiverAudio.loadWorklet_(ctx, options.workletUrl);
      if (self.disposed_) {
        return self;
      }
      const modulation = 'deviationHz' in source ? source : prepareFmModulation(source.samples, source.sampleRate, ctx.sampleRate, options.modulation);
      if (modulation.sampleRate !== ctx.sampleRate) {
        throw new Error(`FM modulation is at ${modulation.sampleRate} Hz but the context runs at ${ctx.sampleRate} Hz`);
      }
      await self.connect_(modulation, options);
    } catch (err) {
      self.dispose();
      throw err;
    }

    return self;
  }

  get context(): AudioContext {
    return this.ctx_;
  }

  get params(): Readonly<Partial<FmReceiverParams>> {
    return this.params_;
  }

  get status(): FmReceiverStatus | null {
    return this.status_;
  }

  /** Worklet processing time per 128-frame quantum (mean and max over the last 50 ms), ms. */
  get cpu(): Readonly<{ mean: number; max: number }> {
    return this.cpu_;
  }

  get passageS(): number {
    return this.passageS_;
  }

  get cycleS(): number {
    return this.cycleS_;
  }

  get isMuted(): boolean {
    return this.muted_;
  }

  get isDisposed(): boolean {
    return this.disposed_;
  }

  /** Live parameter change; takes effect on the audio thread within one ramp (30 ms). */
  setParams(update: Partial<FmReceiverParams>): void {
    this.params_ = { ...this.params_, ...update };
    this.postParams_();
  }

  setMuted(muted: boolean): void {
    this.muted_ = muted;
    this.postParams_();
  }

  pause(): void {
    this.setParams({ paused: true });
  }

  resume(): void {
    if (this.ctx_.state === 'suspended') {
      this.ctx_.resume().catch(() => undefined);
    }
    this.setParams({ paused: false });
  }

  /** Restart the passage from its first word. */
  repeatPassage(): void {
    this.post_({ type: 'repeat' });
  }

  seek(positionS: number): void {
    this.post_({ type: 'seek', positionS });
  }

  currentCaption(): CaptionCue | null {
    return this.cue_;
  }

  /** Called whenever the caption changes (null in pauses). Returns an unsubscribe. */
  onCaption(listener: (cue: CaptionCue | null) => void): () => void {
    this.captionListeners_.add(listener);

    return () => this.captionListeners_.delete(listener);
  }

  dispose(): void {
    if (this.disposed_) {
      return;
    }
    this.disposed_ = true;
    if (FmReceiverAudio.active_ === this) {
      FmReceiverAudio.active_ = null;
    }
    this.unsubscribeVolume_?.();
    this.unsubscribeVolume_ = null;
    this.captionListeners_.clear();
    if (this.node_) {
      this.post_({ type: 'dispose' });
      this.node_.port.onmessage = null;
      this.node_.disconnect();
      this.node_ = null;
    }
    if (this.ownsContext_) {
      this.ctx_.close().catch(() => undefined);
    }
  }

  private static loadWorklet_(ctx: AudioContext, url?: string | URL): Promise<void> {
    let loading = loadedContexts_.get(ctx);
    if (!loading) {
      const context = ctx;
      const load = (): Promise<void> => (url ? context.audioWorklet.addModule(url) : context.audioWorklet.addModule(new URL('./fm-receiver.worklet.ts', import.meta.url)));
      // One retry, then a loud error: a hashed chunk answered with the app's HTML page (stale deploy, dev rebuild)
      // fails addModule with a MIME-type error, and a silent failure here looks like "audio is broken"
      loading = load()
        .catch(() => load())
        .catch((err: unknown) => {
          // Keep successful and in-flight loads shared, but let the next start retry after an outage.
          loadedContexts_.delete(ctx);
          const detail = err instanceof Error ? err.message : String(err);
          console.error(`Receiver worklet module failed to load twice (${detail}). The page may be out of date: reload it.`);
          throw err;
        });
      loadedContexts_.set(ctx, loading);
    }

    return loading;
  }

  private connect_(modulation: FmModulation, options: FmReceiverAudioOptions): Promise<void> {
    // Android WebView can resolve addModule even when evaluation threw before
    // registerProcessor. A later start must be able to load a working module.
    let node: AudioWorkletNode;
    try {
      node = new AudioWorkletNode(this.ctx_, FM_RECEIVER_PROCESSOR_NAME, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    } catch (error) {
      loadedContexts_.delete(this.ctx_);
      throw error;
    }
    this.node_ = node;
    node.connect(options.destination ?? this.ctx_.destination);
    const ready = new Promise<void>((resolve) => {
      node.port.onmessage = (ev: MessageEvent<FmFromWorkletMessage>): void => {
        const msg = ev.data;
        if (msg.type === 'ready') {
          this.passageS_ = msg.passageS;
          this.cycleS_ = msg.cycleS;
          resolve();
        } else {
          this.onStatus_(msg);
        }
      };
    });
    // The worklet gets its own copy so the caller's buffer is never shared or detached.
    const deviationHz = Float32Array.from(modulation.deviationHz);
    this.post_(
      {
        type: 'init',
        deviationHz,
        peakDeviationHz: modulation.peakDeviationHz,
        preEmphasis: modulation.preEmphasis,
        audioLowHz: modulation.audioLowHz,
        audioHighHz: modulation.audioHighHz,
        params: this.effectiveParams_(),
        options: options.receiver ?? {},
      },
      [deviationHz.buffer]
    );
    if (this.volumeSource_) {
      this.unsubscribeVolume_ = this.volumeSource_.onChange(() => this.postParams_());
    }

    return ready;
  }

  private onStatus_(msg: FmStatusMessage): void {
    this.status_ = msg.status;
    this.cpu_ = { mean: msg.cpuMsPerQuantum, max: msg.cpuMsMax };
    if (!this.captions_) {
      return;
    }
    const cue = this.captions_.cueAt(msg.status.positionS);
    if (cue !== this.cue_) {
      this.cue_ = cue;
      for (const l of this.captionListeners_) {
        l(cue);
      }
    }
  }

  private effectiveParams_(): Partial<FmReceiverParams> {
    const knob = this.params_.volume ?? 0.8;
    const prefs = this.volumeSource_ ? this.volumeSource_.volume(this.volumeChannel_) : 1;

    return { ...this.params_, volume: this.muted_ ? 0 : knob * prefs };
  }

  private postParams_(): void {
    this.post_({ type: 'params', params: this.effectiveParams_() });
  }

  private post_(msg: FmToWorkletMessage, transfer: Transferable[] = []): void {
    this.node_?.port.postMessage(msg, transfer);
  }
}
