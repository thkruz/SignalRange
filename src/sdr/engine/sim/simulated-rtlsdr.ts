/**
 * A simulated RTL-SDR Blog V3 that the receiver engine drives exactly as it drives the WebUSB dongle.
 *
 * It implements the same source surface as rftk's RtlsdrWebusbSource (start with a sink, stop, dispose, retune,
 * setGain, info, stats, continuity) and pushes the same thing: cu8 blocks of `transferBytes` at the sample rate,
 * paced by this computer's clock. Inside, a scene of virtual transmitters at absolute frequencies is rendered at the
 * antenna port around the tuned centre (sim-scene.ts), then goes through rftk's RTL-SDR Blog V3 front-end model
 * (tuner gain steps, noise, clipping, clock error, passband, centre spike, 8-bit converter). Retuning and gain act on
 * the scene and the front end only; nothing downstream knows the radio is simulated.
 *
 * Deterministic: the same seed, programme and sequence of tunings and gains at the same block boundaries give the same
 * bytes. Receive only: nothing here can transmit.
 */

import { RADIO_NAMES } from '@app/ham/radio-names';
import { RTLSDR_BLOG_V3 } from '@klgs/equipment/receivers/rtlsdr-blog-v3';
import type { IqFrame, StreamEvent } from '@rftk/dsp-types';
import type { RtlsdrWebusbSource } from '@rftk/iq-rtlsdr';
import { ReceiverFrontend } from '@rftk/rx-frontend';
import type { ProgrammeTracks } from './sim-programme';
import type { ProgrammeBuilderClient } from './sim-programme-builder';
import { SCENE_FULL_SCALE_DBM, SceneRenderer, type VirtualTransmitter } from './sim-scene';

/** The members of the WebUSB RTL-SDR source the engine uses; the simulated radio provides every one of them. */
export type RtlSourceSurface = Pick<RtlsdrWebusbSource, 'info' | 'stats' | 'completed' | 'continuity' | 'start' | 'stop' | 'dispose' | 'retune' | 'setGain' | 'setSampleRate'>;
type Sink = Parameters<RtlsdrWebusbSource['start']>[0];
type Info = RtlsdrWebusbSource['info'];

/** RTL tuner AGC ('auto') is not modelled; the simulated tuner holds this step instead. */
export const SIM_AUTO_GAIN_DB = 29.7;
export const SIM_RADIO_LABEL = `Simulated ${RADIO_NAMES['rtlsdr-blog-v3'].short}`;

export interface SimulatedRtlsdrOptions {
  centerFrequencyHz: number;
  sampleRateHz?: number;
  tunerGainDb?: number | 'auto';
  transferBytes?: number;
  seed: number;
  /**
   * ADC clip fit (rftk). Default 'broadband': the sandbox scene is several strong FM stations in one view, which is the
   * condition that fit was made on (probe, 97.5 MHz, label 49.6: 27.7 % of bytes on the rails with 'broadband', 50 % with
   * 'single-tone'; the real radio on one strong station measured about 25 %). Use 'single-tone' for one lone carrier.
   */
  clip?: 'single-tone' | 'broadband';
  /** Adds the antenna-port external noise and the seeded weak signals (sim-ambient.ts). Default on; the scene tests that need an empty band switch it off. */
  ambient?: boolean;
  /** Compute every sample the long way (the reference the fast wideband path is tested against). */
  exact?: boolean;
  /** Start of this listening session, any integer (the worker passes the wall clock in seconds; tests pass a fixed value). Moves every station's programme position. Absent or 0: none. */
  sessionStart?: number;
  /** Multipath on the broadcast stations (sim-multipath.ts). Default on; a level-prediction test switches it off because the channel fades the carrier. */
  multipath?: boolean;
  scene: readonly VirtualTransmitter[];
  tracks: ProgrammeTracks;
  /** Milliseconds from a fixed point; replaced in tests. */
  now?: () => number;
  /** Called when the source fell behind its clock and skipped samples (the computer could not render in time). */
  onStall?: (skippedSamples: number) => void;
  /** The player's frequency correction, ppm (the error read on a known carrier). Default 0. */
  ppmCorrection?: number;
  /** Another radio's front end over the same scene (simulated-hackrf.ts). Default: the RTL-SDR Blog V3. */
  makeFrontend?: (sampleRateHz: number, centreHz: number, gainDb: number) => ReceiverFrontend;
  /**
   * Builds the programmes in a worker (sim-programme-builder.ts): the stream never waits for a build, and a station whose
   * programme is not there yet fades in when it arrives. Absent (tests): built in place, the clock moved by the build time.
   */
  builder?: ProgrammeBuilderClient;
}

/** Blocks rendered before idle time builds the programmes nobody has needed yet (about 10 s of stream), so the first picture is not delayed. */
const WARM_AFTER_BLOCKS = 150;

/** Weight of the newest block in the recent cost: about the last 30 blocks count. */
const RECENT_WEIGHT = 1 / 30;
/** Blocks before the recent cost says anything: the first ones build programmes and warm the code up. */
const SETTLE_BLOCKS = 90;
/** Share of a block's duration above which the model cannot keep up: the worker has the samples to move as well. */
const SLOW_FRACTION = 0.9;

/**
 * The builder worker builds the first programme a view needs at once (the station nearest the centre, the one listened to),
 * then rests after each job for this many times the job's build time, so it adds at most a sixth of a core to the page. It
 * builds only what the captured band needs (its stations and the neighbour loops), then idles. Unpaced and
 * building every station ahead of need, it ran a full core beside the stream for the first 8 s of every session, and pages
 * running side by side starved each other's streams (pacing lowers that load but does not remove it: each view's first
 * build still runs beside the stream). A station waiting for its programme plays its stand-in, so pacing changes when a
 * programme arrives, not what is on the air.
 */
const BUILD_REST = 5;

export class SimulatedRtlsdrSource implements RtlSourceSurface {
  readonly stats = { framesOut: 0n, samplesOut: 0n, samplesLost: 0n, deviceOverruns: 0n, truncatedBytes: 0n };
  /** Cost of the most recent blocks: scene and front end, ms. */
  readonly cost = { blocks: 0, sceneMs: 0, frontendMs: 0, lastSceneMs: 0, lastFrontendMs: 0, recentMs: 0 };
  /** Rail bytes (0 or 255) in the last block, from the front end. */
  lastRailBytes = 0;
  protected frontend_: ReceiverFrontend;
  private ppm_: number;
  protected readonly scene_: SceneRenderer;
  private readonly blockSamples_: number;
  protected readonly rate_: number;
  private readonly now_: () => number;
  protected centre_: number;
  private gain_: number | 'auto';
  private next_ = 0;
  protected running_ = false;
  private disposed_ = false;
  private timer_: ReturnType<typeof setTimeout> | null = null;
  protected pending_: StreamEvent[] = [];
  private resolveDone_: () => void = () => undefined;
  private readonly done_: Promise<void>;
  private sceneBuf_: Float32Array;

  constructor(private readonly opts_: SimulatedRtlsdrOptions) {
    this.rate_ = opts_.sampleRateHz ?? 2_048_000;
    this.blockSamples_ = (opts_.transferBytes ?? 262_144) >> 1;
    this.centre_ = opts_.centerFrequencyHz;
    this.gain_ = opts_.tunerGainDb ?? 'auto';
    this.now_ = opts_.now ?? (() => performance.now());
    this.ppm_ = opts_.ppmCorrection ?? 0;
    this.frontend_ =
      opts_.makeFrontend?.(this.rate_, this.centre_, this.gainDb_()) ??
      new ReceiverFrontend({
        profile: RTLSDR_BLOG_V3,
        sampleRateHz: this.rate_,
        centreHz: this.centre_,
        gainDb: this.gainDb_(),
        seed: opts_.seed,
        clip: opts_.clip ?? 'broadband',
        reference: { kind: 'dbm', fullScaleDbm: SCENE_FULL_SCALE_DBM },
      });
    this.scene_ = new SceneRenderer(opts_.scene, opts_.tracks, opts_.seed, {
      ambient: opts_.ambient !== false,
      session: opts_.sessionStart ?? 0,
      multipath: opts_.multipath !== false,
      deferBuild: opts_.builder !== undefined,
      exact: opts_.exact === true,
    });
    this.scene_.setReceiverGainDb(this.gainDb_());
    this.scene_.prepare(this.rate_);
    this.sceneBuf_ = new Float32Array(2 * this.blockSamples_);
    this.done_ = new Promise<void>((r) => {
      this.resolveDone_ = r;
    });
  }

  get completed(): Promise<void> {
    return this.done_;
  }

  get continuity(): { hostBytes: number; transfers: number; transportFailures: number; shortTransfers: number } {
    return { hostBytes: Number(this.stats.samplesOut) * 2, transfers: Number(this.stats.framesOut), transportFailures: 0, shortTransfers: 0 };
  }

  get info(): Info {
    return {
      format: 'cu8',
      sampleRateHz: this.rate_,
      centerFrequencyHz: this.centre_,
      label: SIM_RADIO_LABEL,
      centerFrequencyKnown: true,
      calibration: { state: 'uncalibrated' },
      hardware: {
        tuner: 'r820t',
        tunerGainDb: this.gain_,
        appliedGainDb: this.frontend_.gainDb,
        simulated: true,
        seed: this.opts_.seed,
        // A modelled radio with its bias tee off: nothing to switch
        biasTeeObserved: 'off',
        biasTeeForcedOff: 'not-needed',
      },
      capabilities: { live: true, seekable: false, retunable: true, finite: false, exactLossCounts: false },
      provenance: { kind: 'synthetic', meta: { model: 'rtlsdr-blog-v3', profile: RTLSDR_BLOG_V3.id } },
    };
  }

  /** The front end, for level predictions (dbfsOf) in tests and diagnostics. */
  get frontend(): ReceiverFrontend {
    return this.frontend_;
  }

  get scene(): SceneRenderer {
    return this.scene_;
  }

  /** Stream index of the next block. */
  get nextSample(): number {
    return this.next_;
  }

  /** Programme build time not yet taken off the real-time clock, ms. */
  private buildMs_ = 0;

  /** Total ms spent building programmes while rendering (first picture and retunes). */
  get programmeBuildMs(): number {
    return this.builtTotalMs_;
  }
  private builtTotalMs_ = 0;
  private warm_ = true;
  private buildsSeen_ = 0;
  private lastBuildDoneAt_ = -Infinity;
  /** The centre the last build was asked for: the first job after a retune does not wait. */
  private buildCentre_ = Number.NaN;

  private gainDb_(): number {
    return this.gain_ === 'auto' ? SIM_AUTO_GAIN_DB : this.gain_;
  }

  /** True when the recent blocks took too long to compute for the stream to stay whole. */
  behind(): boolean {
    const blockMs = (this.blockSamples_ / this.rate_) * 1000;

    return this.cost.blocks > SETTLE_BLOCKS && this.cost.recentMs > blockMs * SLOW_FRACTION;
  }

  /** Renders the next block: scene at the antenna port, then the V3 front end. Used by the clock and by tests. */
  renderBlock(): IqFrame {
    const n = this.blockSamples_;
    const buf = this.sceneBuf_;
    buf.fill(0);
    const t0 = this.now_();
    // A correction of c ppm moves the local oscillator up by that much, so every signal reads c ppm lower
    this.scene_.render(buf, n, this.next_, this.centre_ * (1 + this.ppm_ * 1e-6), this.rate_);
    const t1 = this.now_();
    const bytes = this.frontend_.process(buf);
    const t2 = this.now_();
    this.lastRailBytes = this.frontend_.stats.railBytes;
    this.cost.blocks++;
    // A programme built for a station that just came into the band is load, not render cost; the clock is moved by it
    const built = this.scene_.consumeBuildMs();
    this.buildMs_ += built;
    this.builtTotalMs_ += built;
    this.cost.lastSceneMs = t1 - t0 - built;
    this.cost.lastFrontendMs = t2 - t1;
    this.cost.sceneMs += t1 - t0 - built;
    this.cost.frontendMs += t2 - t1;
    // Over the last second or so, so that the slow first blocks are forgotten
    const spent = this.cost.lastSceneMs + this.cost.lastFrontendMs;
    this.cost.recentMs = this.cost.blocks === 1 ? spent : this.cost.recentMs + (spent - this.cost.recentMs) * RECENT_WEIGHT;
    const events = this.pending_;
    this.pending_ = [];
    const frame: IqFrame = { data: bytes, count: n, startSample: BigInt(this.next_), ...(events.length ? { events } : {}) };
    this.next_ += n;

    return frame;
  }

  async start(sink: Sink): Promise<void> {
    if (this.disposed_) {
      throw new Error('The simulated radio is disposed');
    }
    if (this.running_) {
      throw new Error('The simulated radio is already started');
    }
    this.running_ = true;
    const periodMs = (this.blockSamples_ / this.rate_) * 1000;
    let t0 = this.now_();
    let made = 0;
    const tick = (): void => {
      if (!this.running_) {
        return;
      }
      const builder = this.opts_.builder;
      if (builder && !builder.failed) {
        // Ask the builder worker for the most urgent programme not built yet (one in flight at a time), before the blocks:
        // the first tick asks for the stations in the starting view, so they replace their stand-ins as early as possible
        if (this.running_ && !builder.busy) {
          const now = this.now_();
          if (builder.finished !== this.buildsSeen_) {
            this.buildsSeen_ = builder.finished;
            this.lastBuildDoneAt_ = now;
          }
          const rested = this.centre_ !== this.buildCentre_ || now >= this.lastBuildDoneAt_ + builder.lastMs * BUILD_REST;
          const job = rested ? this.scene_.nextBuildJob(this.centre_, this.rate_) : null;
          if (job && !this.scene_.isAheadJob(job, this.centre_, this.rate_)) {
            builder.request(job);
            this.buildCentre_ = this.centre_;
          }
        }
      } else if (builder) {
        this.scene_.buildHere();
      }
      const due = Math.floor((this.now_() - t0) / periodMs) + 1;
      // Never catch up more than a few blocks: a stalled timer must not become a burst. The skipped time is lost, as a
      // dongle's buffer overflowing loses it.
      if (due - made > 4) {
        const skipped = (due - made - 4) * this.blockSamples_;
        this.next_ += skipped;
        this.stats.samplesLost += BigInt(skipped);
        made = due - 4;
        this.opts_.onStall?.(skipped);
      }
      while (made < due && this.running_) {
        const frame = this.renderBlock();
        made++;
        if (this.buildMs_ > 0) {
          // The block was late only because a programme was built: no samples are lost for it
          t0 += this.buildMs_;
          this.buildMs_ = 0;
        }
        if (sink.pressure === 'full') {
          this.stats.samplesLost += BigInt(frame.count);
        }
        const r = sink.push(frame);
        if (r.accepted > 0) {
          this.stats.framesOut++;
          this.stats.samplesOut += BigInt(r.accepted);
        }
      }
      // Idle time after the blocks are made: build one more programme ahead of its first view (not load for the clock)
      if (this.running_ && (!builder || builder.failed) && this.warm_ && this.cost.blocks > WARM_AFTER_BLOCKS) {
        const w = this.scene_.warmNext();
        if (w > 0) {
          t0 += w;
          this.builtTotalMs_ += w;
        } else {
          this.warm_ = false;
        }
      }
      this.timer_ = setTimeout(tick, Math.max(0, t0 + made * periodMs - this.now_()));
    };
    tick();
    await Promise.resolve();
  }

  async stop(): Promise<void> {
    this.running_ = false;
    if (this.timer_ !== null) {
      clearTimeout(this.timer_);
    }
    this.timer_ = null;
    this.resolveDone_();
    await Promise.resolve();
  }

  async dispose(): Promise<void> {
    await this.stop();
    this.disposed_ = true;
  }

  async retune(centerFrequencyHz: number): Promise<void> {
    this.centre_ = centerFrequencyHz;
    this.frontend_.setCentreHz(centerFrequencyHz);
    if (this.running_) {
      this.pending_.push({ kind: 'retune', centerFrequencyHz });
    }
    await Promise.resolve();
  }

  setPpmCorrection(ppm: number): void {
    this.ppm_ = Number.isFinite(ppm) ? ppm : 0;
  }

  async setSampleRate(): Promise<void> {
    // The engine never changes the rate of a running RTL-SDR (it restarts the session); the simulated radio keeps its rate
    await Promise.reject(new Error('The simulated radio keeps the sample rate it was started with.'));
  }

  async setGain(g: { tunerGainDb: number | 'auto' }): Promise<void> {
    this.gain_ = g.tunerGainDb;
    this.frontend_.setGainDb(this.gainDb_());
    this.scene_.setReceiverGainDb(this.gainDb_());
    if (this.running_) {
      this.pending_.push({ kind: 'gain-change', hardware: this.info.hardware ?? {} });
    }
    await Promise.resolve();
  }
}
