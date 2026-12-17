/**
 * Page side of the receiver engine (Phase 51 stage 1). Starts the I/O and DSP workers, keeps the latest spectrum for
 * the display, and reports sample continuity. The page never touches samples.
 *
 * Receive only.
 */
import type { ContinuitySummary } from './engine-math';
import { chooseCentre, HACKRF_LOSS_OBSERVABILITY, mapSpectrum, summariseContinuity, TEST_SIGNAL_LOSS_OBSERVABILITY } from './engine-math';
import {
  DEFAULT_ENGINE_CONFIG,
  type DspCommand,
  type DspEvent,
  type DspStats,
  type EngineConfig,
  type EngineSourceKind,
  type IoCommand,
  type IoContinuity,
  type IoEvent,
  type SourceInfo,
  SPECTRUM_FFT,
} from './protocol';

export type EngineState = 'idle' | 'starting' | 'running' | 'stopping' | 'lost' | 'error';

/** What a display needs from a source of measured spectra. The prototype receiver and the engine both provide it. */
export interface MeasuredSource {
  /** Non-null while there is something measured to draw. */
  readonly radio: unknown | null;
  readonly spectrumSeq: number;
  follow(s: { tunedHz: number; mode: string; filterHz: number; view: { centerHz: number; spanHz: number }; volume: number; squelch: number }, nowMs: number): void;
  /** Fills `out` with linear power per display bin (full scale = 1); returns the median level in dBFS, or null. */
  spectrumRow(view: { centerHz: number; spanHz: number }, out: Float32Array): number | null;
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
  /** Folder that holds the WebAssembly DSP builds and their manifest, with a trailing slash. */
  wasmBaseUrl: string;
  /** Asks the browser for a HackRF when none is remembered. Must be called from a user gesture. */
  requestHackrf(): Promise<boolean>;
  now(): number;
}

interface UsbApi {
  getDevices(): Promise<{ vendorId: number; productId: number }[]>;
  requestDevice(o: { filters: { vendorId: number; productId: number }[] }): Promise<unknown>;
  addEventListener(type: 'connect' | 'disconnect', fn: () => void): void;
}
const HACKRF = { vendorId: 0x1d50, productId: 0x6089 };
const usbApi = (): UsbApi | null => (typeof navigator === 'undefined' ? null : ((navigator as unknown as { usb?: UsbApi }).usb ?? null));

export function webUsbAvailable(): boolean {
  return usbApi() !== null;
}

export function browserDeps(): EngineDeps {
  return {
    createIoWorker: () => new Worker(new URL('./io.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
    createDspWorker: () => new Worker(new URL('./dsp.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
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
}

export class SdrEngine implements MeasuredSource {
  private io_: WorkerLike | null = null;
  private dsp_: WorkerLike | null = null;
  private state_: EngineState = 'idle';
  private message_ = '';
  private config_: EngineConfig = { ...DEFAULT_ENGINE_CONFIG };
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

  follow(s: { view: { centerHz: number; spanHz: number } }, nowMs: number): void {
    if (this.state_ !== 'running' || this.retunePending_ !== null || nowMs - this.lastRetuneAt_ < RETUNE_INTERVAL_MS) {
      return;
    }
    const want = chooseCentre(s.view, this.config_.centerFrequencyHz, this.config_.sampleRateHz);
    if (want !== this.config_.centerFrequencyHz) {
      this.lastRetuneAt_ = nowMs;
      this.retunePending_ = want;
      this.send_({ type: 'retune', centerFrequencyHz: want });
    }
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

    return mapSpectrum(sp, this.spectrumRateHz_, view.centerHz - this.spectrumCentreHz_, view.spanHz, out, 1e-14, this.scratch_);
  }

  // ---- control -----------------------------------------------------------------------------------------------------
  /** Starts receiving. For a HackRF this must be called from a user gesture the first time, so the browser can ask. */
  async start(source: EngineSourceKind, over: Partial<EngineConfig> = {}): Promise<void> {
    if (this.state_ === 'starting' || this.state_ === 'stopping') {
      return;
    }
    this.config_ = { ...this.config_, ...over, source };
    this.message_ = '';
    if (source === 'hackrf') {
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

  setGain(lnaGainDb: number, vgaGainDb: number): void {
    this.config_.lnaGainDb = lnaGainDb;
    this.config_.vgaGainDb = vgaGainDb;
    if (this.state_ === 'running') {
      this.send_({ type: 'gain', lnaGainDb, vgaGainDb });
    }
    this.changed_();
  }

  diagnostics(): EngineDiagnostics {
    const now = this.deps_.now();
    const recent = (times: number[]): number => times.filter((t) => now - t <= 1000).length;
    const observable = this.config_.source === 'hackrf' ? HACKRF_LOSS_OBSERVABILITY : TEST_SIGNAL_LOSS_OBSERVABILITY;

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
    };
  }

  dispose(): void {
    this.wantRunning_ = false;
    this.clearRecovery_();
    this.longTaskObserver_?.disconnect();
    this.longTaskObserver_ = null;
    this.io_?.terminate();
    this.dsp_?.terminate();
    this.io_ = null;
    this.dsp_ = null;
    this.dspReady_ = null;
    this.spectrum_ = null;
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
        this.watchLongTasks_();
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
    } else if (m.type === 'stats') {
      this.dspStats_ = m.stats;
    }
  }

  private fail_(message: string, deviceGone: boolean): void {
    this.spectrum_ = null;
    this.retunePending_ = null;
    this.message_ = message;
    if (this.wantRunning_ && this.config_.source === 'hackrf' && (deviceGone || this.state_ === 'running')) {
      // The radio went away (or the stream broke) while it was meant to be running: wait for it and start again
      this.setState_('lost');
      this.startRecovery_();

      return;
    }
    this.wantRunning_ = false;
    this.setState_('error');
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
        if (this.wantRunning_ && this.state_ === 'lost' && devices.some((d) => d.vendorId === HACKRF.vendorId && d.productId === HACKRF.productId)) {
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

/** The one engine of the page. */
export function sdrEngine(): SdrEngine {
  shared ??= new SdrEngine(browserDeps());

  return shared;
}
