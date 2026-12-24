/**
 * Page side of the receiver engine (Phase 51). Starts the I/O and DSP workers and the audio output, keeps the latest
 * spectrum for the display, tells the DSP worker where to listen, and reports sample continuity, stream breaks and
 * audio health. The page never touches samples: audio goes from the DSP worker straight to the audio worklet.
 *
 * Receive only.
 */
import { DEFAULT_BANDWIDTH_HZ } from '@rftk/demod';
import type { ContinuitySummary, LatencyEstimate } from './engine-math';
import {
  chooseCentre,
  demodModeFor,
  HACKRF_LOSS_OBSERVABILITY,
  latencyFromProbe,
  mapSpectrum,
  RTLSDR_LOSS_OBSERVABILITY,
  summariseContinuity,
  TEST_SIGNAL_LOSS_OBSERVABILITY,
} from './engine-math';
import { type ReceiveGains, snapGains } from './gains';
import {
  type AudioControl,
  type AudioStats,
  COARSE_SPAN_HZ,
  clampRxCentreHz,
  DEFAULT_ENGINE_CONFIG,
  DEFAULT_SCENE,
  type Discontinuity,
  type DiscontinuityCause,
  type DspCommand,
  type DspEvent,
  type DspStats,
  type EngineConfig,
  type EngineSourceKind,
  type IoCommand,
  type IoContinuity,
  type IoEvent,
  MAX_DISCONTINUITIES_KEPT,
  type SceneAntenna,
  type SceneSettings,
  type SourceInfo,
  SPECTRUM_FFT,
  type VfoSettings,
  ZOOM_FFT,
} from './protocol';
import {
  capabilitiesFor,
  clampSampleRate,
  clampTuning,
  detectRadioKind,
  HACKRF_USB_ID,
  type RadioKind,
  RTLSDR_DEFAULT_TUNER_GAIN_DB,
  radioIdentity,
  SDR_USB_FILTERS,
} from './radio-kinds';
import type { ProgrammeTracks } from './sim/sim-programme';
import type { SimRadioScene } from './sim/sim-scene';

/** A zoom spectrum older than this is not drawn (the receiver stopped or moved). */
const ZOOM_STALE_MS = 500;

export type EngineState = 'idle' | 'starting' | 'running' | 'stopping' | 'lost' | 'error';

/** What a display needs from a source of measured spectra. The prototype receiver and the engine both provide it. */
export interface MeasuredSource {
  /** Non-null while there is something measured to draw. */
  readonly radio: unknown | null;
  readonly spectrumSeq: number;
  follow(s: { tunedHz: number; mode: string; filterHz: number; view: { centerHz: number; spanHz: number }; volume: number; squelch: number }, nowMs: number): void;
  /** Fills `out` with linear power per display bin (full scale = 1); returns the median level in dBFS, or null. */
  spectrumRow(view: { centerHz: number; spanHz: number }, out: Float32Array): number | null;
  spectrumBinHz?(view: { centerHz: number; spanHz: number }): number | null;
  /** Stream breaks learned since the last call, for marking on the waterfall. */
  takeBreakMarks?(): BreakMark[];
  /** The filter width the receiver really uses for these settings, Hz: what a display should draw and name. */
  receiveFilterHz?(mode: string, tunedHz: number, filterHz: number): number;
  /** Where the passband sits against the tuned frequency in this mode; absent means centred. Each receiver has its own geometry. */
  passbandSide?(mode: string): { side: 'upper' | 'lower' | 'centred'; offsetHz: number };
}

/** A stream break as the waterfall needs it: what, and between which two moments (ms since the epoch). */
export interface BreakMark {
  cause: DiscontinuityCause;
  earliestMs: number;
  latestMs: number;
  positionKnown: boolean;
}

/** The sound card side of the engine. The worklet behind it takes audio from the DSP worker through `workerPort`. */
export interface EngineAudio {
  readonly workerPort: MessagePort;
  control(m: AudioControl): void;
  onStats(fn: (s: AudioStats) => void): void;
  /** `AudioContext.getOutputTimestamp()`: the context time being heard at a `performance.now()`. */
  outputTimestamp(): { contextTime: number; performanceTime: number };
  /** ms since the epoch at `performance.now() === 0` on the page. */
  timeOriginMs(): number;
  resume(): Promise<boolean>;
  running(): boolean;
  close(): void;
}

interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
}

export interface EngineDeps {
  createIoWorker(): WorkerLike;
  createDspWorker(): WorkerLike;
  /** The simulated radio's programme builder (sim-programme-builder.worker.ts). Absent: the io worker builds in place. */
  createSimBuilderWorker?(): WorkerLike;
  /** Folder that holds the WebAssembly DSP builds and their manifest, with a trailing slash. */
  wasmBaseUrl: string;
  /** Asks the browser for a HackRF when none is remembered. Must be called from a user gesture. */
  requestHackrf(): Promise<boolean>;
  /** Asks the browser for any supported radio (HackRF or RTL-SDR) and says which one the user picked. Must be called from a user gesture. */
  requestRadio?(): Promise<RadioPick | null>;
  /** Opens the sound card. Must be called from a user gesture. Absent where there is no audio (tests). */
  createAudio?(): Promise<EngineAudio>;
  now(): number;
}

/** The radio the user chose in the browser's chooser. */
export interface RadioPick {
  kind: RadioKind;
  serialNumber?: string;
  productName?: string;
  /** What the UI calls it, for example "KerberosSDR tuner 2". */
  label: string;
}

interface UsbDeviceInfo {
  vendorId: number;
  productId: number;
  serialNumber?: string | null;
  productName?: string | null;
}

interface UsbApi {
  getDevices(): Promise<UsbDeviceInfo[]>;
  requestDevice(o: { filters: { vendorId: number; productId: number }[] }): Promise<UsbDeviceInfo>;
  addEventListener(type: 'connect' | 'disconnect', fn: () => void): void;
}
const HACKRF = HACKRF_USB_ID;
const usbApi = (): UsbApi | null => (typeof navigator === 'undefined' ? null : ((navigator as unknown as { usb?: UsbApi }).usb ?? null));

export function webUsbAvailable(): boolean {
  return usbApi() !== null;
}

async function browserAudio(workletUrl: string): Promise<EngineAudio> {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule(workletUrl);
  const node = new AudioWorkletNode(ctx, 'sdr-elastic', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
  node.connect(ctx.destination);
  const channel = new MessageChannel();
  node.port.postMessage({ type: 'port', port: channel.port1 } satisfies AudioControl, [channel.port1]);
  let listener: ((s: AudioStats) => void) | null = null;
  node.port.onmessage = (ev: MessageEvent<AudioStats>) => listener?.(ev.data);

  return {
    workerPort: channel.port2,
    control: (m) => node.port.postMessage(m),
    onStats: (fn) => {
      listener = fn;
    },
    outputTimestamp: () => {
      const t = ctx.getOutputTimestamp();

      return { contextTime: t.contextTime ?? 0, performanceTime: t.performanceTime ?? 0 };
    },
    timeOriginMs: () => performance.timeOrigin,
    resume: async () => {
      await ctx.resume();

      return ctx.state === 'running';
    },
    running: () => ctx.state === 'running',
    close: () => {
      node.disconnect();
      void ctx.close();
    },
  };
}

export function browserDeps(): EngineDeps {
  return {
    createAudio: () => browserAudio(new URL('/sdr/audio-worklet.js', window.location.origin).href),
    createIoWorker: () => new Worker(new URL('./io.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
    createDspWorker: () => new Worker(new URL('./dsp.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
    createSimBuilderWorker: () => new Worker(new URL('./sim/sim-programme-builder.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
    // Served from the site root (public/sdr), whatever route the page is on
    wasmBaseUrl: new URL('/sdr/', window.location.origin).href,
    requestHackrf: async () => {
      const usb = usbApi();
      if (!usb) {
        throw new Error('This browser cannot reach USB radios (use Chrome, Edge or Brave).');
      }
      // A radio allowed once is remembered by the browser: only ask when there is none
      if ((await usb.getDevices()).some((d) => d.vendorId === HACKRF.vendorId && d.productId === HACKRF.productId)) {
        return true;
      }
      try {
        await usb.requestDevice({ filters: [HACKRF] });

        return true;
      } catch (e) {
        if (e instanceof Error && e.name === 'NotFoundError') {
          return false;
        }
        throw e;
      }
    },
    requestRadio: async () => {
      const usb = usbApi();
      if (!usb) {
        throw new Error('This browser cannot reach USB radios (use Chrome, Edge or Brave).');
      }
      try {
        // Always ask: a KerberosSDR shows four tuners and only the user knows which antenna is on which
        const d = await usb.requestDevice({ filters: [...SDR_USB_FILTERS] });
        const kind = detectRadioKind(d);

        return kind ? { kind, serialNumber: d.serialNumber ?? undefined, productName: d.productName ?? undefined, label: radioIdentity(d, kind) } : null;
      } catch (e) {
        if (e instanceof Error && e.name === 'NotFoundError') {
          return null;
        }
        throw e;
      }
    },
    now: () => performance.now(),
  };
}

/** Do not retune the hardware more often than this, ms. */
const RETUNE_INTERVAL_MS = 250;
/** After the radio disappears, look for it again this often, ms. */
const RECOVERY_INTERVAL_MS = 1500;

export interface EngineDiagnostics {
  state: EngineState;
  message: string;
  info: SourceInfo | null;
  dspVariant: string | null;
  continuity: ContinuitySummary | null;
  dsp: DspStats | null;
  /** Spectra received from the DSP worker in the last second. */
  spectraPerSecond: number;
  /** New spectra actually drawn in the last second. */
  framesPerSecond: number;
  /** Main-thread tasks longer than 50 ms since the engine started, and the longest, ms. */
  longTasks: number;
  longestTaskMs: number;
  /** Times the engine came back by itself after losing the radio. */
  recoveries: number;
  /** Where the receiver is listening, or null before the display has said. */
  vfo: VfoSettings | null;
  /** The contributors asked for; what the DSP worker is doing with them is in `dsp.scene`. */
  scene: SceneSettings;
  /** Audio output health, or null while there is no sound card behind the engine. */
  audio: AudioStats | null;
  /** True while the engine's audio is meant to be heard. */
  audioOn: boolean;
  latency: LatencyEstimate | null;
  /** The most recent stream breaks, oldest first, and how many older ones were dropped from the list. */
  discontinuities: Discontinuity[];
  discontinuitiesDropped: number;
  /** Receive gains in force, dB, as sent to the radio. */
  gains: ReceiveGains;
  /** Fraction (0 to 1) of raw 8-bit values at full scale in the latest report, or null when unknown. */
  fullScaleFraction: number | null;
  /** Simulated radio only: I/O worker compute per block, ms (scene and front-end model), or null. */
  simCost?: { sceneMs: number; frontendMs: number; blockMs: number; recentMs?: number; slow?: boolean } | null;
}

export class SdrEngine implements MeasuredSource {
  private io_: WorkerLike | null = null;
  private dsp_: WorkerLike | null = null;
  private state_: EngineState = 'idle';
  private message_ = '';
  private config_: EngineConfig = { ...DEFAULT_ENGINE_CONFIG };
  private picked_: RadioPick | null = null;
  /** Programme audio for the simulated radio, and the I/O worker it was last sent to (sent once per worker). */
  private simProgramme_: { samples: Float32Array; audioRateHz: number } | null = null;
  private simProgrammeSentTo_: WorkerLike | null = null;
  /** The bench's antenna model: per-station terms (simulated radio, hybrid stations) and the opt-in real-sample attenuation. */
  private antenna_: { stationTermsDb: Record<string, number>; realSamplesDb: number | null } | null = null;
  private info_: SourceInfo | null = null;
  private dspVariant_: string | null = null;
  private dspReady_: Promise<void> | null = null;
  private ioContinuity_: IoContinuity | null = null;
  private dspStats_: DspStats | null = null;
  private spectrum_: Float32Array | null = null;
  private spectrumCentreHz_ = 0;
  private spectrumRateHz_ = 0;
  private spectrumSeq_ = 0;
  private drawnSeq_ = -1;
  private readonly scratch_ = new Float32Array(SPECTRUM_FFT);
  private readonly zoomScratch_ = new Float32Array(ZOOM_FFT);
  private zoom_: { dbfs: Float32Array; centreHz: number; rateHz: number; usableHalfHz: number; at: number } | null = null;
  private wantRunning_ = false;
  private recoveries_ = 0;
  private recoveryTimer_: ReturnType<typeof setInterval> | null = null;
  private lastRetuneAt_ = -1e9;
  private retunePending_: number | null = null;
  private readonly spectrumTimes_: number[] = [];
  private readonly frameTimes_: number[] = [];
  private longTasks_ = 0;
  private longestTaskMs_ = 0;
  private longTaskObserver_: PerformanceObserver | null = null;
  private listeners_: (() => void)[] = [];
  private audio_: EngineAudio | null = null;
  private audioStarting_: Promise<boolean> | null = null;
  private audioAttached_ = false;
  private audioWanted_ = true;
  private audioStats_: AudioStats | null = null;
  private latency_: LatencyEstimate | null = null;
  private volume_ = 0.25;
  private vfo_: VfoSettings | null = null;
  private vfoSent_ = '';
  private scene_: SceneSettings = DEFAULT_SCENE;
  private sceneSent_ = '';
  private programme_: ProgrammeTracks | null = null;
  private programmeSent_ = false;
  /** Programme audio held for each station, so a restarted worker can be given it again. */
  private readonly sceneAudio_ = new Map<string, { samples: Float32Array; audioRateHz: number; label: string }>();
  private readonly sceneAudioSent_ = new Set<string>();
  private discontinuities_: Discontinuity[] = [];
  private discontinuitiesDropped_ = 0;
  private marks_: BreakMark[] = [];

  constructor(private readonly deps_: EngineDeps) {}

  onChange(fn: () => void): () => void {
    this.listeners_.push(fn);

    return () => {
      this.listeners_ = this.listeners_.filter((l) => l !== fn);
    };
  }

  get state(): EngineState {
    return this.state_;
  }

  /** True while the engine is the picture source, including while it waits for a lost radio to come back. */
  get active(): boolean {
    return this.state_ !== 'idle';
  }

  get config(): EngineConfig {
    return { ...this.config_ };
  }

  // ---- MeasuredSource ----------------------------------------------------------------------------------------------
  get radio(): SourceInfo | null {
    return this.state_ === 'running' && this.spectrum_ ? this.info_ : null;
  }

  get spectrumSeq(): number {
    return this.spectrumSeq_;
  }

  follow(s: { tunedHz: number; mode: string; filterHz: number; view: { centerHz: number; spanHz: number }; volume: number; squelch?: number }, nowMs: number): void {
    // The receiver listens where the program is tuned. Inside the received band this never touches the hardware.
    const mode = demodModeFor(s.mode, s.tunedHz);
    this.vfo_ = {
      frequencyHz: s.tunedHz,
      mode,
      bandwidthHz: mode !== 'wfm' && Number.isFinite(s.filterHz) && s.filterHz > 0 ? s.filterHz : null,
      ...this.channelSwitches_(),
      ...(s.squelch ? { squelch: s.squelch } : {}),
    };
    this.sendVfo_();
    const gain = (Math.max(0, Math.min(10, s.volume)) / 10) ** 2;
    if (gain !== this.volume_) {
      this.volume_ = gain;
      this.audio_?.control({ type: 'volume', gain });
    }
    if (this.state_ !== 'running' || this.retunePending_ !== null || nowMs - this.lastRetuneAt_ < RETUNE_INTERVAL_MS) {
      return;
    }
    const want = this.centreFor_(s.view);
    if (want !== this.config_.centerFrequencyHz) {
      this.lastRetuneAt_ = nowMs;
      this.retunePending_ = want;
      this.send_({ type: 'retune', centerFrequencyHz: want });
    }
  }

  /**
   * Broadcast FM is received through the wide filter a broadcast receiver has, whatever the narrow filter is set to;
   * every other mode uses the filter as set.
   */
  receiveFilterHz(mode: string, tunedHz: number, filterHz: number): number {
    const m = demodModeFor(mode, tunedHz);

    // The channel path carries at most this much, whatever is asked for
    return Math.min(m === 'wfm' || !(filterHz > 0) ? DEFAULT_BANDWIDTH_HZ[m] : filterHz, 2 * COARSE_SPAN_HZ);
  }

  /** The engine's sideband channel starts 300 Hz from the carrier (`channelHalfWidthHz`); CW and the rest are centred */
  passbandSide(mode: string): { side: 'upper' | 'lower' | 'centred'; offsetHz: number } {
    const m = demodModeFor(mode, 0);

    return { side: m === 'usb' ? 'upper' : m === 'lsb' ? 'lower' : 'centred', offsetHz: 300 };
  }

  takeBreakMarks(): BreakMark[] {
    const out = this.marks_;
    this.marks_ = [];

    return out;
  }

  spectrumRow(view: { centerHz: number; spanHz: number }, out: Float32Array): number | null {
    const sp = this.spectrum_;
    if (!sp || this.state_ !== 'running') {
      return null;
    }
    if (this.spectrumSeq_ !== this.drawnSeq_) {
      this.drawnSeq_ = this.spectrumSeq_;
      this.stamp_(this.frameTimes_);
    }

    const z = this.zoomFor_(view);
    if (z) {
      return mapSpectrum(z.dbfs, z.rateHz, view.centerHz - z.centreHz, view.spanHz, out, 1e-14, this.zoomScratch_);
    }

    return mapSpectrum(sp, this.spectrumRateHz_, view.centerHz - this.spectrumCentreHz_, view.spanHz, out, 1e-14, this.scratch_);
  }

  /**
   * Width of the FFT bins behind the picture of `view`, Hz: 122 Hz when the view lies inside the receiver's channel
   * stream, else the wideband bins (1953 Hz at 8 MS/s). Null when the engine has no picture.
   */
  spectrumBinHz(view: { centerHz: number; spanHz: number }): number | null {
    if (!this.spectrum_ || this.state_ !== 'running') {
      return null;
    }
    const z = this.zoomFor_(view);

    return z ? z.rateHz / z.dbfs.length : this.spectrumRateHz_ / this.spectrum_.length;
  }

  /** The zoom spectrum, when it is fresh and covers the whole view. */
  private zoomFor_(view: { centerHz: number; spanHz: number }): typeof this.zoom_ {
    const z = this.zoom_;
    if (!z || this.deps_.now() - z.at > ZOOM_STALE_MS) {
      return null;
    }

    return Math.abs(view.centerHz - z.centreHz) + view.spanHz / 2 <= z.usableHalfHz ? z : null;
  }

  // ---- control -----------------------------------------------------------------------------------------------------
  /**
   * Starts receiving. Call it from a user gesture: the browser needs one to ask for a HackRF the first time and to open
   * the sound card. With `view` the hardware starts on the centre that view needs, so no retune follows the start.
   */
  async start(source: EngineSourceKind, over: Partial<EngineConfig> = {}, view?: { centerHz: number; spanHz: number }): Promise<void> {
    await this.start_(source, over, view, false);
  }

  /**
   * Starts receiving from whichever supported radio the user picks in the browser's chooser (HackRF or RTL-SDR; a
   * KerberosSDR lists its four tuners). Call it from a user gesture.
   */
  async startRadio(over: Partial<EngineConfig> = {}, view?: { centerHz: number; spanHz: number }): Promise<void> {
    if (this.state_ === 'starting' || this.state_ === 'stopping') {
      return;
    }
    if (!this.deps_.requestRadio) {
      await this.start_('hackrf', over, view, false);

      return;
    }
    let pick: RadioPick | null;
    try {
      pick = await this.deps_.requestRadio();
    } catch (e) {
      this.fail_(e instanceof Error ? e.message : String(e), false);

      return;
    }
    if (!pick) {
      return;
    }
    this.picked_ = pick;
    await this.start_(pick.kind, { ...over, ...(pick.serialNumber ? { deviceSerial: pick.serialNumber } : {}) }, view, true);
  }

  /**
   * Starts the simulated RTL-SDR Blog V3: virtual stations at absolute frequencies through the rftk front-end model,
   * delivered to the same DSP, display and receiver as a real RTL-SDR (cu8 blocks, tuner gain steps, overload).
   * `programme` is the decoded audio its stations play. With `openAudio` false (a start nobody asked for, without a user
   * gesture) the sound card is left closed until the user starts audio.
   */
  async startSimulated(
    seed: number,
    programme: { samples: Float32Array; audioRateHz: number },
    over: Partial<EngineConfig> = {},
    view?: { centerHz: number; spanHz: number },
    openAudio = true,
    scene?: SimRadioScene,
    radio: 'rtlsdr' | 'hackrf' = 'rtlsdr',
    ppm = 0
  ): Promise<void> {
    if (this.state_ === 'starting' || this.state_ === 'stopping') {
      return;
    }
    if (this.simProgramme_?.samples !== programme.samples) {
      this.simProgramme_ = programme;
      this.simProgrammeSentTo_ = null;
    }
    this.picked_ = null;
    await this.start_(radio, { ...over, simulated: { seed, ...(scene ? { scene } : {}), ...(ppm ? { ppm } : {}) } }, view, true, openAudio);
  }

  /** The simulated radio's frequency correction, ppm. */
  setSimPpm(ppm: number): void {
    const sim = this.config_.simulated;
    if (!sim || (sim.ppm ?? 0) === ppm) return;
    this.config_.simulated = { ...sim, ppm };
    this.send_({ type: 'sim-ppm', ppm });
  }

  /** True while the configured source is the simulated RTL-SDR rather than a radio on USB. */
  get simulated(): boolean {
    return this.config_.simulated !== undefined;
  }

  /** The radio chosen by `startRadio`, or null. */
  get pickedRadio(): RadioPick | null {
    return this.picked_;
  }

  /**
   * The bench's antenna model, from the game: `stationTermsDb` is the per-station gain table (dB by station id, added to each
   * simulated station), sent to the simulated radio and to the DSP worker when it changes, never per sample. `realSamplesDb`
   * is the opt-in attenuation of a real radio's own samples (null = off; anything above 0 is treated as 0).
   */
  setAntennaLevels(levels: { stationTermsDb: Record<string, number>; realSamplesDb: number | null }): void {
    const next = { stationTermsDb: levels.stationTermsDb, realSamplesDb: levels.realSamplesDb === null ? null : Math.min(0, levels.realSamplesDb) };
    if (JSON.stringify(next) === JSON.stringify(this.antenna_)) {
      return;
    }
    this.antenna_ = next;
    if (this.config_.simulated) {
      this.send_({ type: 'station-terms', terms: next.stationTermsDb });
    }
    this.sendScene_();
  }

  /** What the bench's antenna model last set, or null (diagnostics and tests). */
  get antennaLevels(): { stationTermsDb: Record<string, number>; realSamplesDb: number | null } | null {
    return this.antenna_;
  }

  /** Sets the RTL-SDR tuner gain: one of the table steps in dB, or 'auto'. */
  setTunerGain(tunerGainDb: number | 'auto'): void {
    this.config_.tunerGainDb = tunerGainDb;
    if (this.state_ === 'running' && this.config_.source === 'rtlsdr') {
      this.send_({ type: 'tuner-gain', tunerGainDb });
    }
    // Simulated stations follow the tuner gain: the DSP worker gets it with the scene
    this.sendScene_();
    this.changed_();
  }

  /** The kind of radio now configured, or null for the test signal. */
  get radioKind(): RadioKind | null {
    return this.config_.source === 'test-signal' ? null : this.config_.source;
  }

  private centreFor_(view: { centerHz: number; spanHz: number }): number {
    const kind = this.radioKind;
    const caps = kind ? capabilitiesFor(kind) : null;
    const want = chooseCentre(view, this.config_.centerFrequencyHz, this.config_.sampleRateHz, caps?.usableFraction);

    if (kind === 'rtlsdr') {
      return clampTuning(kind, want);
    }

    // A HackRF takes centres from 1 MHz to 6 GHz only; asking for one outside would repeat every interval
    return this.config_.source === 'hackrf' ? clampRxCentreHz(want) : want;
  }

  private async start_(
    source: EngineSourceKind,
    over: Partial<EngineConfig>,
    view: { centerHz: number; spanHz: number } | undefined,
    picked: boolean,
    openAudio = true
  ): Promise<void> {
    if (this.state_ === 'starting' || this.state_ === 'stopping') {
      return;
    }
    // The simulated radio is asked for each time; any other start opens real hardware or the test signal
    const { simulated: _simulated, ...unsimulated } = this.config_;
    this.config_ = unsimulated;
    if (source === 'rtlsdr') {
      // Defaults for an RTL-SDR; anything the caller passes wins
      const caps = capabilitiesFor('rtlsdr');
      this.config_ = { ...this.config_, sampleRateHz: caps.defaultSampleRateHz, tunerGainDb: RTLSDR_DEFAULT_TUNER_GAIN_DB, transferBytes: 262_144 };
      if (over.sampleRateHz !== undefined) {
        over = { ...over, sampleRateHz: clampSampleRate('rtlsdr', over.sampleRateHz) };
      }
    } else {
      if (this.config_.source === 'rtlsdr') {
        // Coming back from an RTL-SDR: its rate and serial mean nothing to the next source
        const { deviceSerial: _serial, tunerGainDb: _gain, ppm: _ppm, ...rest } = this.config_;
        this.config_ = { ...rest, sampleRateHz: DEFAULT_ENGINE_CONFIG.sampleRateHz };
      }
      if (source === 'hackrf') {
        this.picked_ = null;
      }
    }
    this.config_ = { ...this.config_, ...over, source };
    // The test signal's stations are placed from the frequency asked for, wherever the hardware centre ends up
    this.config_.testReferenceHz = this.config_.centerFrequencyHz;
    if (view) {
      this.config_.centerFrequencyHz = this.centreFor_(view);
    }
    this.message_ = '';
    // Opened here, inside the gesture; reception does not wait for it
    if (openAudio) {
      void this.startAudio();
    }
    if (source === 'hackrf' && !picked) {
      try {
        if (!(await this.deps_.requestHackrf())) {
          return;
        }
      } catch (e) {
        this.fail_(e instanceof Error ? e.message : String(e), false);

        return;
      }
    }
    this.wantRunning_ = true;
    this.begin_();
  }

  stop(): void {
    this.wantRunning_ = false;
    this.clearRecovery_();
    if (this.state_ === 'running' || this.state_ === 'starting') {
      this.setState_('stopping');
      this.send_({ type: 'stop' });
    } else if (this.state_ !== 'stopping') {
      this.spectrum_ = null;
      this.setState_('idle');
    }
  }

  /** Whether the channel runs and is heard. A mission's scene is measured with the sound off too; elsewhere the channel runs for its audio only. */
  private channelSwitches_(): Pick<VfoSettings, 'enabled' | 'muted'> {
    const heard = this.audioWanted_ && this.audio_ !== null;

    return this.config_.simulated?.scene ? { enabled: true, muted: !heard } : { enabled: heard };
  }

  /** Opens the sound card (first call, from a user gesture) and lets the receiver be heard. */
  async startAudio(): Promise<boolean> {
    this.audioWanted_ = true;
    if (!this.audio_ && this.deps_.createAudio) {
      this.audioStarting_ ??= this.deps_
        .createAudio()
        .then((a) => {
          this.audio_ = a;
          a.onStats((st) => this.onAudioStats_(st));
          a.control({ type: 'volume', gain: this.volume_ });
          this.attachAudio_();

          return true;
        })
        .catch(() => false)
        .finally(() => {
          this.audioStarting_ = null;
        });
      await this.audioStarting_;
    }
    const ok = this.audio_ ? await this.audio_.resume().catch(() => false) : false;
    if (this.vfo_) {
      this.vfo_ = { ...this.vfo_, ...this.channelSwitches_() };
    }
    this.sendVfo_();
    this.changed_();

    return ok;
  }

  /** Silences the receiver. The picture carries on. */
  stopAudio(): void {
    this.audioWanted_ = false;
    if (this.vfo_) {
      this.vfo_ = { ...this.vfo_, ...this.channelSwitches_() };
    }
    this.sendVfo_();
    this.changed_();
  }

  /** True while the receiver's squelch passes audio (also with the squelch off); same form as the prototype receiver's. */
  get squelchOpen(): boolean {
    return this.dspStats_?.receiver.squelchOpen ?? true;
  }

  /** True while the receiver's audio is going to the sound card. */
  get audioRunning(): boolean {
    return this.audioWanted_ && this.audio_ !== null && this.audio_.running() && this.state_ === 'running';
  }

  /**
   * Sets the two receive gains. Any value is clamped and snapped to what the radio accepts (see gains.ts). While the
   * radio runs this sends one `gain` command: the driver issues the LNA and VGA gain requests with the stream still
   * running (no stop, no restart). Remembered for the next start. The RF amplifier and antenna port power have no
   * setting here.
   */
  setGains(want: { lnaDb?: unknown; vgaDb?: unknown }): ReceiveGains {
    const g = snapGains(want, this.gains);
    const changed = g.lnaDb !== this.config_.lnaGainDb || g.vgaDb !== this.config_.vgaGainDb;
    this.config_.lnaGainDb = g.lnaDb;
    this.config_.vgaGainDb = g.vgaDb;
    if (changed && this.state_ === 'running' && this.config_.source === 'hackrf') {
      this.send_({ type: 'gain', lnaGainDb: g.lnaDb, vgaGainDb: g.vgaDb });
    }
    this.changed_();

    return g;
  }

  /** What the engine is set to read from. */
  get source(): EngineSourceKind {
    return this.config_.source;
  }

  /** The gains in force: as last sent to the radio (the driver's reply only says accepted, it does not repeat the value). */
  get gains(): ReceiveGains {
    return { lnaDb: this.config_.lnaGainDb, vgaDb: this.config_.vgaGainDb };
  }

  diagnostics(): EngineDiagnostics {
    const now = this.deps_.now();
    const recent = (times: number[]): number => times.filter((t) => now - t <= 1000).length;
    const observable = this.config_.source === 'hackrf' ? HACKRF_LOSS_OBSERVABILITY : this.config_.source === 'rtlsdr' ? RTLSDR_LOSS_OBSERVABILITY : TEST_SIGNAL_LOSS_OBSERVABILITY;

    return {
      state: this.state_,
      message: this.message_,
      info: this.info_,
      dspVariant: this.dspVariant_,
      continuity: this.ioContinuity_ ? summariseContinuity(this.ioContinuity_, this.dspStats_, this.config_.sampleRateHz, observable) : null,
      dsp: this.dspStats_,
      spectraPerSecond: recent(this.spectrumTimes_),
      framesPerSecond: recent(this.frameTimes_),
      longTasks: this.longTasks_,
      longestTaskMs: this.longestTaskMs_,
      recoveries: this.recoveries_,
      vfo: this.vfo_,
      scene: this.scene_,
      audio: this.audioStats_,
      audioOn: this.audioRunning,
      latency: this.latency_,
      discontinuities: this.discontinuities_.slice(),
      discontinuitiesDropped: this.discontinuitiesDropped_,
      gains: this.gains,
      fullScaleFraction: this.ioContinuity_?.fullScaleFraction ?? null,
      simCost: this.ioContinuity_?.simCost ?? null,
    };
  }

  dispose(): void {
    this.wantRunning_ = false;
    this.clearRecovery_();
    this.longTaskObserver_?.disconnect();
    this.longTaskObserver_ = null;
    this.io_?.terminate();
    this.dsp_?.terminate();
    this.builder_?.terminate();
    this.io_ = null;
    this.dsp_ = null;
    this.dspReady_ = null;
    this.spectrum_ = null;
    this.audio_?.close();
    this.audio_ = null;
    this.audioAttached_ = false;
    this.vfoSent_ = '';
    this.sceneSent_ = '';
    this.programmeSent_ = false;
    this.sceneAudioSent_.clear();
    this.state_ = 'idle';
  }

  // ---- internals ---------------------------------------------------------------------------------------------------
  private begin_(): void {
    this.setState_('starting');
    this.ensureWorkers_()
      .then(() => {
        if (!this.wantRunning_) {
          this.setState_('idle');

          return;
        }
        this.longTasks_ = 0;
        this.longestTaskMs_ = 0;
        this.discontinuities_ = [];
        this.discontinuitiesDropped_ = 0;
        this.marks_ = [];
        this.latency_ = null;
        this.audio_?.control({ type: 'reset-stats' });
        this.watchLongTasks_();
        this.attachAudio_();
        this.vfoSent_ = '';
        this.sceneSent_ = '';
        this.programmeSent_ = false;
        this.sceneAudioSent_.clear();
        this.sendVfo_();
        if (this.config_.simulated && this.simProgramme_ && this.simProgrammeSentTo_ !== this.io_) {
          this.send_({ type: 'sim-programme', samples: this.simProgramme_.samples, audioRateHz: this.simProgramme_.audioRateHz });
          this.simProgrammeSentTo_ = this.io_;
        }
        if (this.config_.simulated && this.antenna_) {
          this.send_({ type: 'station-terms', terms: this.antenna_.stationTermsDb });
        }
        this.send_({ type: 'start', config: this.config_ });
      })
      .catch((e: unknown) => this.fail_(e instanceof Error ? e.message : String(e), false));
  }

  private ensureWorkers_(): Promise<void> {
    if (this.dspReady_) {
      return this.dspReady_;
    }
    const io = this.deps_.createIoWorker();
    const dsp = this.deps_.createDspWorker();
    this.io_ = io;
    this.dsp_ = dsp;
    const channel = new MessageChannel();
    io.postMessage({ type: 'attach', port: channel.port1 } satisfies IoCommand, [channel.port1]);
    dsp.postMessage({ type: 'attach', port: channel.port2 } satisfies DspCommand, [channel.port2]);
    // The simulated radio builds its programmes in a worker of its own, reached by a port (a worker made inside the io
    // worker breaks the bundler); the io worker falls back to building in place without it
    this.builder_?.terminate();
    this.builder_ = this.deps_.createSimBuilderWorker?.() ?? null;
    if (this.builder_) {
      const b = new MessageChannel();
      this.builder_.postMessage({ type: 'connect', port: b.port1 }, [b.port1]);
      io.postMessage({ type: 'sim-builder', port: b.port2 } satisfies IoCommand, [b.port2]);
    }
    io.onmessage = (ev) => this.onIo_(ev.data as IoEvent);
    io.onerror = (ev) => this.fail_(`The radio worker stopped: ${ev.message}`, false);
    this.dspReady_ = new Promise<void>((resolve, reject) => {
      dsp.onmessage = (ev) => {
        const m = ev.data as DspEvent;
        if (m.type === 'ready') {
          this.dspVariant_ = m.variant;
          resolve();
        } else if (m.type === 'error') {
          reject(new Error(`The signal processing engine could not start: ${m.message}`));
          this.fail_(`Signal processing failed: ${m.message}`, false);
        } else {
          this.onDsp_(m);
        }
      };
      dsp.onerror = (ev) => {
        reject(new Error(`The signal processing worker stopped: ${ev.message}`));
        this.fail_(`The signal processing worker stopped: ${ev.message}`, false);
      };
    });
    dsp.postMessage({ type: 'init', wasmBaseUrl: this.deps_.wasmBaseUrl } satisfies DspCommand);
    // A failed start must not leave a rejected promise behind for the next attempt
    this.dspReady_.catch(() => {
      this.io_?.terminate();
      this.dsp_?.terminate();
      this.io_ = null;
      this.dsp_ = null;
      this.dspReady_ = null;
      this.audioAttached_ = false;
      this.vfoSent_ = '';
      this.sceneSent_ = '';
      this.programmeSent_ = false;
      this.sceneAudioSent_.clear();
    });

    return this.dspReady_;
  }

  private onIo_(m: IoEvent): void {
    if (m.type === 'started') {
      this.info_ = m.info;
      this.config_.centerFrequencyHz = m.info.centerFrequencyHz;
      this.spectrum_ = null;
      this.clearRecovery_();
      this.message_ = '';
      this.setState_('running');
    } else if (m.type === 'status') {
      this.ioContinuity_ = m.continuity;
      this.changed_();
    } else if (m.type === 'retuned') {
      this.config_.centerFrequencyHz = m.centerFrequencyHz;
      this.retunePending_ = null;
      if (this.info_) {
        this.info_ = { ...this.info_, centerFrequencyHz: m.centerFrequencyHz };
      }
    } else if (m.type === 'discontinuity') {
      const d = m.discontinuity;
      this.discontinuities_.push(d);
      if (this.discontinuities_.length > MAX_DISCONTINUITIES_KEPT) {
        this.discontinuities_.shift();
        this.discontinuitiesDropped_++;
      }
      if (d.cause !== 'start') {
        this.marks_.push({ cause: d.cause, earliestMs: d.earliestMs, latestMs: d.latestMs, positionKnown: d.positionKnown });
      }
      this.changed_();
    } else if (m.type === 'stopped') {
      this.ioContinuity_ = m.continuity;
      this.spectrum_ = null;
      this.retunePending_ = null;
      this.setState_('idle');
    } else {
      if (m.continuity) {
        this.ioContinuity_ = m.continuity;
      }
      this.fail_(m.message, m.deviceGone);
    }
  }

  private onDsp_(m: DspEvent): void {
    if (m.type === 'spectrum') {
      // A spectrum computed before a retune describes the old centre: it carries its own centre and rate
      this.spectrum_ = m.dbfs;
      this.spectrumCentreHz_ = m.centerFrequencyHz;
      this.spectrumRateHz_ = m.sampleRateHz;
      this.spectrumSeq_++;
      this.stamp_(this.spectrumTimes_);
    } else if (m.type === 'zoom-spectrum') {
      this.zoom_ = { dbfs: m.dbfs, centreHz: m.centerFrequencyHz, rateHz: m.sampleRateHz, usableHalfHz: m.usableHalfHz, at: this.deps_.now() };
    } else if (m.type === 'stats') {
      this.dspStats_ = m.stats;
    }
  }

  /** Hands the worklet's port to the DSP worker, once both exist. */
  private attachAudio_(): void {
    if (this.audioAttached_ || !this.audio_ || !this.dsp_) {
      return;
    }
    this.audioAttached_ = true;
    this.dsp_.postMessage({ type: 'audio-port', port: this.audio_.workerPort } satisfies DspCommand, [this.audio_.workerPort]);
  }

  /** Who contributes to what the receiver hears: the radio's own samples and the simulated stations. */
  get scene(): SceneSettings {
    return this.scene_;
  }

  /**
   * Changes the contributors. Each switches alone and takes effect at the next block: the radio keeps streaming, the
   * receiver keeps its tuning and the audio is not restarted.
   */
  setScene(scene: SceneSettings): void {
    // A caller that does not mention the audio keeps what is loaded
    this.scene_ = {
      hardwareEnabled: scene.hardwareEnabled,
      transmitters: scene.transmitters.map((t) => ({ ...t, audio: t.audio === undefined ? (this.audioLabel_(t.id) ?? undefined) : t.audio })),
    };
    this.sendScene_();
  }

  /** Programme material for `SceneSettings.virtualStations`; sent once to the DSP worker and again after a restart. */
  setSceneProgramme(tracks: ProgrammeTracks | null): void {
    this.programme_ = tracks;
    this.programmeSent_ = false;
    this.sendScene_();
  }

  private audioLabel_(id: string): { label: string; seconds: number } | null {
    const a = this.sceneAudio_.get(id);

    return a ? { label: a.label, seconds: a.samples.length / a.audioRateHz } : null;
  }

  /**
   * Gives a simulated station programme audio (mono, in [-1, 1], at SCENE_AUDIO_RATE_HZ), or takes it away with null
   * and the station goes back to its tone. The engine keeps the samples and sends them again to a restarted worker.
   */
  setSceneAudio(id: string, samples: Float32Array | null, audioRateHz: number, label: string): void {
    this.sceneAudioSent_.delete(id);
    if (samples === null) {
      this.sceneAudio_.delete(id);
    } else {
      this.sceneAudio_.set(id, { samples, audioRateHz, label });
    }
    const info = this.audioLabel_(id);
    this.scene_ = { hardwareEnabled: this.scene_.hardwareEnabled, transmitters: this.scene_.transmitters.map((t) => (t.id === id ? { ...t, audio: info } : t)) };
    this.sendScene_();
  }

  private sendSceneAudio_(): void {
    if (!this.dsp_) {
      return;
    }
    for (const t of this.scene_.transmitters) {
      const a = this.sceneAudio_.get(t.id);
      if (this.sceneAudioSent_.has(t.id)) {
        continue;
      }
      this.sceneAudioSent_.add(t.id);
      if (a) {
        // A copy is transferred; the held samples stay for a restart
        const copy = a.samples.slice();
        this.dsp_.postMessage({ type: 'scene-audio', id: t.id, audioRateHz: a.audioRateHz, samples: copy, label: a.label } satisfies DspCommand, [copy.buffer]);
      } else {
        this.dsp_.postMessage({ type: 'scene-audio', id: t.id, samples: null } satisfies DspCommand);
      }
    }
  }

  private sendScene_(): void {
    if (!this.dsp_) {
      return;
    }
    // Audio first, so the scene that names it finds it already there
    this.sendSceneAudio_();
    if (this.programme_ && !this.programmeSent_) {
      this.programmeSent_ = true;
      this.dsp_.postMessage({ type: 'scene-programme', tracks: this.programme_ } satisfies DspCommand);
    }
    // With an RTL-SDR as the source (real or simulated) the scene carries its tuner gain; 'auto' when none was set
    const antenna: SceneAntenna | undefined = this.antenna_
      ? { stationTermsDb: this.antenna_.stationTermsDb, ...(this.antenna_.realSamplesDb !== null && !this.config_.simulated ? { realSamplesDb: this.antenna_.realSamplesDb } : {}) }
      : undefined;
    const withAntenna: SceneSettings = antenna ? { ...this.scene_, antenna } : this.scene_;
    const scene: SceneSettings =
      this.config_.source === 'rtlsdr' ? { ...withAntenna, frontEnd: { radio: 'rtlsdr-v3', tunerGainDb: this.config_.tunerGainDb ?? 'auto' } } : withAntenna;
    const key = JSON.stringify(scene);
    if (key !== this.sceneSent_) {
      this.sceneSent_ = key;
      this.dsp_.postMessage({ type: 'scene', scene } satisfies DspCommand);
    }
  }

  private sendVfo_(): void {
    this.sendScene_();
    if (!this.vfo_ || !this.dsp_) {
      return;
    }
    const key = JSON.stringify(this.vfo_);
    if (key !== this.vfoSent_) {
      this.vfoSent_ = key;
      this.dsp_.postMessage({ type: 'vfo', vfo: this.vfo_ } satisfies DspCommand);
    }
  }

  private onAudioStats_(st: AudioStats): void {
    this.audioStats_ = st;
    if (this.audio_ && st.probe) {
      this.latency_ = latencyFromProbe(st, this.audio_.outputTimestamp(), this.audio_.timeOriginMs(), this.dspStats_?.receiver.filterDelayMs ?? 0);
    }
  }

  private fail_(message: string, deviceGone: boolean): void {
    this.spectrum_ = null;
    this.retunePending_ = null;
    this.message_ = message;
    if (this.wantRunning_ && this.config_.source !== 'test-signal' && !this.config_.simulated && (deviceGone || this.state_ === 'running')) {
      // The radio went away (or the stream broke) while it was meant to be running: wait for it and start again
      this.setState_('lost');
      this.startRecovery_();

      return;
    }
    this.wantRunning_ = false;
    this.setState_('error');
  }

  private isOurRadio_(d: UsbDeviceInfo): boolean {
    const want = this.config_.source === 'test-signal' ? null : this.config_.source;

    return want !== null && detectRadioKind(d) === want && (!this.config_.deviceSerial || d.serialNumber === this.config_.deviceSerial);
  }

  private startRecovery_(): void {
    if (this.recoveryTimer_ !== null) {
      return;
    }
    const attempt = (): void => {
      if (!this.wantRunning_ || this.state_ !== 'lost') {
        return;
      }
      const usb = usbApi();
      void (usb ? usb.getDevices() : Promise.resolve([])).then((devices) => {
        if (this.wantRunning_ && this.state_ === 'lost' && devices.some((d) => this.isOurRadio_(d))) {
          this.recoveries_++;
          this.begin_();
        }
      });
    };
    this.recoveryTimer_ = setInterval(attempt, RECOVERY_INTERVAL_MS);
    usbApi()?.addEventListener('connect', attempt);
  }

  private clearRecovery_(): void {
    if (this.recoveryTimer_ !== null) {
      clearInterval(this.recoveryTimer_);
    }
    this.recoveryTimer_ = null;
  }

  private watchLongTasks_(): void {
    if (this.longTaskObserver_ || typeof PerformanceObserver === 'undefined') {
      return;
    }
    try {
      this.longTaskObserver_ = new PerformanceObserver((list) => {
        if (this.state_ !== 'running') {
          return;
        }
        for (const e of list.getEntries()) {
          this.longTasks_++;
          this.longestTaskMs_ = Math.max(this.longestTaskMs_, e.duration);
        }
      });
      this.longTaskObserver_.observe({ entryTypes: ['longtask'] });
    } catch {
      this.longTaskObserver_ = null;
    }
  }

  private stamp_(times: number[]): void {
    const now = this.deps_.now();
    times.push(now);
    while (times.length > 0 && now - times[0] > 1000) {
      times.shift();
    }
  }

  private builder_: WorkerLike | null = null;

  private send_(m: IoCommand): void {
    this.io_?.postMessage(m);
  }

  private setState_(s: EngineState): void {
    this.state_ = s;
    this.changed_();
  }

  private changed_(): void {
    for (const l of this.listeners_) {
      l();
    }
  }
}

let shared: SdrEngine | null = null;

/** Stops the shared engine if it is running the simulated radio (the scenario that started it is leaving). */
export function stopSimulatedEngine(): void {
  // Workers and the receiver's audio context go with the scenario; the next start makes new ones
  if (shared?.simulated) {
    shared.dispose();
  }
}

/** The one engine of the page. */
export function sdrEngine(): SdrEngine {
  shared ??= new SdrEngine(browserDeps());

  return shared;
}
