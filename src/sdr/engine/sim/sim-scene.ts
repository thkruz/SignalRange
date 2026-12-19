/**
 * Virtual transmitters for the simulated radio, rendered as complex baseband at the antenna port.
 *
 * Each transmitter sits at an absolute frequency with a level in dBm at the antenna port. A block is rendered around
 * whatever centre the simulated radio is tuned to, at its sample rate, before the radio's front end: the front end
 * (rftk rx-frontend) then applies tuner gain, noise, clipping, clock error, passband and the 8-bit converter exactly as
 * the real dongle does. Amplitude 1.0 here is SCENE_FULL_SCALE_DBM at the antenna port.
 *
 * Per transmitter, seeded and deterministic (the measured tells of a synthetic station, phase-53 realfake report):
 * a fixed carrier offset of tens of Hz, a stereo-generator clock error that moves the pilot and RDS with it, and a slow
 * level variation of a few tenths of a dB. A block depends only on the seed, the absolute sample index of its first
 * sample, the tuning and the sample rate, and on whether the transmitter was rendered in the block before (its
 * modulation phase starts from a seeded value when it comes into view).
 *
 * Receive only: these numbers feed the simulated receiver and nothing else.
 */
import type { RdsStation } from '@rftk/signal-synth';
import { AMBIENT_DEFAULT_TERM_DB, ambientDensityDbmPerHz } from './sim-ambient';
import {
  type BackgroundPlan,
  backgroundPlan,
  FEATURE_BIN_HZ,
  gateAt,
  type Intermittent,
  type NarrowCarrier,
  NEIGHBOUR_BAND_HZ,
  type Neighbour,
  SPUR_REFERENCE_RATE_HZ,
} from './sim-background';
import { MultipathChannel, raysFor } from './sim-multipath';
import {
  AMBIENT_LOOP_LENGTH,
  ambientNoiseLoop,
  DIGITAL_SIDEBAND_LOOP_LENGTH,
  DIGITAL_SIDEBAND_MIN_RATE_HZ,
  digitalSidebandLoop,
  HISS_LOOP_LENGTH,
  hissLoop,
  multiplexLoop,
  SIDEBAND_SEGMENT_SAMPLES,
} from './sim-noise';
import { buildRdsLoop, type ProgrammeTracks, RDS_RATE_HZ, WFM_TRACK_RATE_HZ } from './sim-programme';
import type { BuildJob } from './sim-programme-builder';
import type { ProgrammeFormat } from './sim-programme-formats';
import { passageDb, scheduleGains, unitHash } from './sim-programme-schedule';

/** Antenna-port level of scene amplitude 1.0, dBm. */
export const SCENE_FULL_SCALE_DBM = 0;
/** A transmitter is rendered when its carrier is within this distance of the band edge, Hz (FM sidebands reach about 100 kHz). */
const RENDER_MARGIN_HZ = 150_000;
const PILOT_HZ = 19_000;

export type VirtualKind = 'wfm-stereo' | 'wfm-mono' | 'nfm';

export interface StationBearing {
  azDeg: number;
  elDeg: number;
}

export type StationPolarization = 'vertical' | 'horizontal' | 'circular';

/** The antenna term is ramped over this long when the bench changes, seconds (no click, no zipper noise). */
export const ANTENNA_RAMP_S = 0.05;

export interface VirtualTransmitter {
  id: string;
  /** Carrier, Hz, before the per-station offset. */
  frequencyHz: number;
  /**
   * Level, dBm, that an isotropic, matched, lossless antenna would deliver at the receiver site (the "available power
   * density" of the station). The bench's antenna term (gain toward `bearing`, polarisation, mismatch, feed line, adapters,
   * connections) is added per station through `SceneRenderer.setStationTerms`; with no term set the level is rendered as is.
   */
  levelDbm: number;
  /** Where the station is seen from the receiver site: azimuth deg from north, elevation deg. Absent: 0, 0. */
  bearing?: StationBearing;
  /** Transmit polarisation. Absent: vertical. 'circular' stands for mixed or circular broadcast polarisation. */
  polarization?: StationPolarization;
  kind: VirtualKind;
  /** Peak deviation of the whole composite (or voice), Hz. */
  deviationHz: number;
  /** Where in the programme loop this station starts, seconds. */
  programmeOffsetS: number;
  /**
   * The station carries a digital sideband look-alike: a flat noise-like pedestal 110 to 190 kHz either side of the
   * carrier, as stations with in-band digital sidebands show. A spectral look-alike only; it carries no data.
   */
  digitalSidebands?: boolean;
  /**
   * The station's programme format. A broadcast station with a format carries a processed programme (pre-emphasis,
   * compression, limiting: `broadcast-processor.ts`) and, when stereo, real L-R content on the 38 kHz subcarrier. Absent: the
   * raw bulletin recording, mono, as before.
   */
  programme?: ProgrammeFormat;
  /** Stereo pilot injection, fraction of the peak deviation (stereo stations). Seeded within the range real stations show when absent. */
  pilotInjection?: number;
  /** RDS for a broadcast station, with its injection (fraction of the peak deviation). */
  rds?: { station: RdsStation; injection: number };
  /** Level of the digital sideband blocks, dBc per block (lower, upper), overriding the seeded tells. Absent: the tells' values. */
  sidebandDbc?: { lower: number; upper: number };
}

/** Neighbours weaker than this excess over the floor (dB) are not rendered; weaker than the second skip the multipath channel. */
const NEIGHBOUR_RENDER_MIN_DB = -1;
const NEIGHBOUR_MULTIPATH_MIN_DB = 4;

/** kT0 plus the external noise factor at `frequencyHz`, dBm per Hz (the density without the antenna term). */
const KT0_PLUS_FA = (frequencyHz: number): number => ambientDensityDbmPerHz(frequencyHz, 0);

/** The seeded imperfections of one transmitter. */
export interface TransmitterTells {
  carrierOffsetHz: number;
  /** Stereo generator (and audio) clock error, ppm: the pilot sits at 19 kHz x (1 + ppm 1e-6). */
  clockPpm: number;
  /** Stereo pilot injection (fraction of the peak deviation): 8.5 to 9.6 percent, the range measured on broadcast stations. */
  pilotInjection: number;
  /** Playback-rate error of the programme against the recording, ratio about 1 (a few percent either way). */
  audioRate: number;
  /** Where in the programme loop the station starts, as a fraction of the loop. */
  programmeShift: number;
  /** Studio hiss, rms relative to the programme peak, dB (pre-emphasised, 15 kHz band-limited). */
  hissDb: number;
  /** Composite energy above the audio band (16 to 58 kHz), rms relative to the peak deviation, dB: sets the skirt beyond the deviation. */
  multiplexDb: number;
  /** Power of the lower and upper digital sideband look-alike band relative to the carrier, dBc (when the station has one). */
  sidebandLowerDbc: number;
  sidebandUpperDbc: number;
  /** Level variation: sum of sinusoids, dB amplitude, period s, phase rad. */
  wobble: { ampDb: number; periodS: number; phaseRad: number }[];
}

function hash32(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c + 0x7f4a7c15, 0x27d4eb2f);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;

  return h >>> 0;
}
const unit = (seed: number, station: number, k: number): number => hash32(seed, station, k) / 4294967296;

/** The tells of transmitter `index` for a seed. Carrier offsets 15 to 90 Hz either side, clock 1 to 9 ppm either side. */
export function tellsFor(seed: number, index: number): TransmitterTells {
  const sign = (k: number): number => (unit(seed, index, k) < 0.5 ? -1 : 1);
  const span = (k: number, lo: number, hi: number): number => lo + (hi - lo) * unit(seed, index, k);
  // Three slow components: a few seconds, tens of seconds, about a minute (about 0.1 to 0.15 dB rms in all)
  const wobble = [
    { ampDb: span(10, 0.05, 0.1), periodS: span(11, 2, 6), phaseRad: span(12, 0, 2 * Math.PI) },
    { ampDb: span(13, 0.08, 0.14), periodS: span(14, 10, 25), phaseRad: span(15, 0, 2 * Math.PI) },
    { ampDb: span(16, 0.1, 0.18), periodS: span(17, 40, 90), phaseRad: span(18, 0, 2 * Math.PI) },
  ];

  return {
    carrierOffsetHz: sign(1) * span(2, 15, 90),
    clockPpm: sign(3) * span(4, 1, 9),
    pilotInjection: span(20, 0.085, 0.0955),
    audioRate: 1 + sign(21) * span(22, 0.005, 0.03),
    programmeShift: span(23, 0, 1),
    hissDb: -span(24, 48, 56),
    // Chosen so the skirt 75 to 110 kHz out sits where six real stations put it (blind trial 4: 15 to 27 dB under the top at 90 kHz)
    multiplexDb: -span(27, 21, 27),
    // Typical of measured broadcast stations: about -16 to -20 dBc per band
    sidebandLowerDbc: -span(25, 18, 24),
    sidebandUpperDbc: -span(26, 18, 24),
    wobble,
  };
}

/** Level offset of a transmitter at time t, dB. */
export function wobbleDb(t: TransmitterTells, timeS: number): number {
  let db = 0;
  for (const w of t.wobble) {
    db += w.ampDb * Math.sin((2 * Math.PI * timeS) / w.periodS + w.phaseRad);
  }

  return db;
}

const LUT_BITS = 16;
const LUT_SIZE = 1 << LUT_BITS;
const COS = new Float32Array(LUT_SIZE + 1);
for (let i = 0; i <= LUT_SIZE; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / LUT_SIZE);
}

/** Catmull-Rom cubic at position p of a looped track (p in [0, length)). */
function cubicAt(x: Float32Array, p: number): number {
  const L = x.length;
  const i = Math.floor(p);
  const f = p - i;
  let a0: number;
  let a1: number;
  let a2: number;
  let a3: number;
  if (i >= 1 && i + 2 < L) {
    // Inside the loop (nearly always): no wrapping
    a0 = x[i - 1] as number;
    a1 = x[i] as number;
    a2 = x[i + 1] as number;
    a3 = x[i + 2] as number;
  } else {
    a0 = x[(i + L - 1) % L] as number;
    a1 = x[i % L] as number;
    a2 = x[(i + 1) % L] as number;
    a3 = x[(i + 2) % L] as number;
  }

  return a1 + 0.5 * f * (a2 - a0 + f * (2 * a0 - 5 * a1 + 4 * a2 - a3 + f * (3 * (a1 - a2) + a3 - a0)));
}

/** Linear interpolation in a looped track (p in [0, length)); enough for hiss, whose images sit about 40 dB down. */
function linearAt(x: Float32Array, p: number): number {
  const i = Math.floor(p);
  const f = p - i;
  const a = x[i] as number;
  const b = x[i + 1 === x.length ? 0 : i + 1] as number;

  return a + f * (b - a);
}

interface StationState {
  tx: VirtualTransmitter;
  tells: TransmitterTells;
  rdsLoop: Float32Array | null;
  /** Studio hiss loop (broadcast stations). */
  hiss: Float32Array | null;
  /** Composite energy above the audio band (broadcast stations). */
  multiplex: Float32Array | null;
  /** Digital sideband look-alike loops by sample rate, built when first needed. */
  sidebands: Map<number, Float32Array>;
  /** Carrier phase, cycles. */
  phase: number;
  /** Seconds added to the programme position for this session (0 when no session is given). */
  sessionS: number;
  /** The station's multipath channel (null when multipath is off). */
  channel: MultipathChannel | null;
  /** True when this station was rendered in the previous block. */
  live: boolean;
  /** Antenna term now (the value at the end of the last rendered block), dB. 0 until a table is set. */
  termDb: number;
  /** Antenna term being ramped to, dB. */
  targetDb: number;
  /** Ramp start value, dB, and samples of the ramp already played; rampDone >= rampTotal means arrived. */
  rampFromDb: number;
  rampDone: number;
  rampTotal: number;
  /** A new target was set and its ramp has not started (its length depends on the sample rate, known at render). */
  rampPending: boolean;
  /** In view while its programme was still being built elsewhere: it fades in when the programme arrives. */
  waiting: boolean;
}

// Noise loops are expensive to build and depend only on the seed, the station and the rate: share them
/** Depth of the distant neighbours' programme passages, dB (their loudness swells and falls as a station's does). */
const NEIGHBOUR_PASSAGE_DB = 10;

/** Its fast flutter (the music's own loudness from beat to beat): up to this many dB below, a new value every NEIGHBOUR_FLUTTER_S. */
const NEIGHBOUR_FLUTTER_DB = 6;
const NEIGHBOUR_FLUTTER_S = 0.1;

function neighbourLevelDb(seed: number, t: number): number {
  const x = t / NEIGHBOUR_FLUTTER_S;
  const i = Math.floor(x);
  const f = x - i;
  const flutter = (1 - f) * unitHash(seed, i, 41) + f * unitHash(seed, i + 1, 41);

  return passageDb(seed, t, NEIGHBOUR_PASSAGE_DB) - NEIGHBOUR_FLUTTER_DB * flutter;
}

const loopCache = new Map<string, Float32Array>();
function cachedLoop(key: string, make: () => Float32Array): Float32Array {
  let v = loopCache.get(key);
  if (!v) {
    if (loopCache.size >= 24) {
      loopCache.clear();
    }
    v = make();
    loopCache.set(key, v);
  }

  return v;
}
const cachedHiss = (seed: number, index: number): Float32Array => cachedLoop(`hiss ${seed} ${index}`, () => hissLoop(WFM_TRACK_RATE_HZ, hash32(seed, index, 51)));
const cachedMultiplex = (seed: number, index: number): Float32Array => cachedLoop(`mpx ${seed} ${index}`, () => multiplexLoop(WFM_TRACK_RATE_HZ, hash32(seed, index, 53)));
const cachedSideband = (seed: number, index: number, rateHz: number, lowerDbc: number, upperDbc: number): Float32Array =>
  cachedLoop(`sb ${seed} ${index} ${rateHz} ${lowerDbc} ${upperDbc}`, () => digitalSidebandLoop(rateHz, hash32(seed, index, 52), lowerDbc, upperDbc));

/** A session moves each station's programme position by up to this far, s (four hours: longer than any loop or schedule period, so sessions never line up). */
const SESSION_SPAN_S = 14_400;

/** Renders a list of virtual transmitters as complex baseband around a tuned centre. */
export class SceneRenderer {
  private readonly stations_: StationState[];
  private termsSet_ = false;
  private readonly ambient_: boolean;
  private readonly background_: BackgroundPlan | null;
  private readonly neighbourState_ = new Map<string, { phase: number; pilot: number; live: boolean; channel: MultipathChannel }>();
  private ambientLoops_: { rateHz: number; noise: Float32Array } | null = null;
  private ambientPrevDb_: number | null = null;
  private readonly sessionKey_: number;
  private readonly multipath_: boolean;
  private deferBuild_: boolean;
  private tmp_ = new Float32Array(0);
  private buildMs_ = 0;

  /**
   * `options.ambient` adds what the antenna delivers besides the stations (the external noise and the seeded weak
   * signals of sim-ambient.ts). Only the simulated RTL-SDR turns it on: a real radio in hybrid mode already receives them.
   */
  constructor(
    transmitters: readonly VirtualTransmitter[],
    private readonly tracks_: ProgrammeTracks,
    private readonly seed_: number,
    options: {
      ambient?: boolean /** Start of this listening session (any integer; tests inject it). Absent or 0: the plain timeline. */;
      session?: number /** Multipath on every broadcast station. Default: with `ambient`. */;
      multipath?: boolean /** Programmes are built elsewhere (a builder worker) and adopted into the tracks; render never builds one. */;
      deferBuild?: boolean;
    } = {}
  ) {
    this.ambient_ = options.ambient === true;
    this.multipath_ = options.multipath ?? this.ambient_;
    this.deferBuild_ = options.deferBuild === true;
    const session = (options.session ?? 0) >>> 0;
    this.sessionKey_ = session === 0 ? 0 : hash32(seed_, session, 0x5e55);
    this.background_ = this.ambient_
      ? backgroundPlan(
          seed_,
          transmitters.map((t) => t.frequencyHz)
        )
      : null;
    this.stations_ = transmitters.map((tx, i) => ({
      tx,
      tells: tellsFor(seed_, i),
      sessionS: session === 0 ? 0 : unit(seed_, i + 1000, session) * SESSION_SPAN_S,
      channel: this.multipath_ && tx.kind !== 'nfm' ? new MultipathChannel(raysFor(seed_, i), 2_048_000) : null,
      rdsLoop: tx.rds ? buildRdsLoop(tx.rds.station, tx.rds.injection) : null,
      hiss: tx.kind === 'nfm' ? null : cachedHiss(seed_, i),
      multiplex: tx.kind === 'nfm' ? null : cachedMultiplex(seed_, i),
      sidebands: new Map(),
      phase: 0,
      live: false,
      termDb: 0,
      targetDb: 0,
      rampFromDb: 0,
      rampDone: 0,
      rampTotal: 1,
      rampPending: false,
      waiting: false,
    }));
  }

  /**
   * Sets the antenna term of each station by id, dB (missing ids keep theirs). The first table snaps; a later change
   * ramps over ANTENNA_RAMP_S of stream time. Cheap: no recomputation per sample, and an unchanged value does nothing.
   */
  setStationTerms(terms: Readonly<Record<string, number>>): void {
    for (const st of this.stations_) {
      const t = terms[st.tx.id];
      if (t === undefined || !Number.isFinite(t) || t === st.targetDb) continue;
      st.targetDb = t;
      if (!this.termsSet_) {
        st.termDb = t;
      } else {
        st.rampFromDb = st.termDb;
        st.rampDone = 0;
        st.rampPending = true;
      }
    }
    this.termsSet_ = true;
  }

  /** Milliseconds spent building programmes since the last call (the caller moves its clock by this much; a build is not a stall). */
  consumeBuildMs(): number {
    const v = this.buildMs_;
    this.buildMs_ = 0;

    return v;
  }

  /** Builds the programmes here from now on (the builder worker failed). */
  buildHere(): void {
    this.deferBuild_ = false;
  }

  /**
   * The next programme to build elsewhere, or null when all are built: the stations in the captured band nearest the
   * centre first, then the distant neighbours' two loops, then the other stations nearest first.
   */
  nextBuildJob(centreHz: number, rateHz: number): BuildJob | null {
    const todo = this.stations_
      .filter((st) => st.tx.programme && !this.tracks_.has(st.tx.programme, st.tx.kind === 'wfm-stereo', st.tx.id))
      .map((st) => ({ st, d: Math.abs(st.tx.frequencyHz - centreHz) }))
      .sort((a, b) => a.d - b.d);
    const job = (st: StationState): BuildJob => ({ kind: 'programme', format: st.tx.programme as ProgrammeFormat, stereo: st.tx.kind === 'wfm-stereo', variant: st.tx.id });
    const first = todo[0];
    if (first && first.d <= rateHz / 2 + RENDER_MARGIN_HZ) {
      return job(first.st);
    }
    if (this.background_) {
      for (const k of ['music-hot', 'music-soft'] as const) {
        if (!this.tracks_.hasNeighbour(k)) {
          return { kind: 'neighbour', neighbour: k };
        }
      }
    }

    return first ? job(first.st) : null;
  }

  /**
   * Builds the station's programme the first time it is in the band (a few hundred ms), never earlier. With deferBuild
   * nothing is built here; returns whether the programme is ready.
   */
  private ensureBuilt_(st: StationState): boolean {
    const { tx } = st;
    if (!tx.programme || this.tracks_.has(tx.programme, tx.kind === 'wfm-stereo', tx.id)) {
      return true;
    }
    if (this.deferBuild_) {
      return false;
    }
    const t = performance.now();
    this.tracks_.programme(tx.programme, tx.kind === 'wfm-stereo', tx.id);
    this.buildMs_ += performance.now() - t;

    return true;
  }

  /**
   * Builds the next programme nobody has needed yet (one per call, between blocks), so a retune to a band with stations
   * finds them ready. Returns the ms spent (0 when everything is built).
   */
  warmNext(): number {
    for (const st of this.stations_) {
      const { tx } = st;
      if (tx.programme && !this.tracks_.has(tx.programme, tx.kind === 'wfm-stereo', tx.id)) {
        this.ensureBuilt_(st);

        return this.consumeBuildMs();
      }
    }
    if (this.background_ && this.neighbourWarm_ < 2) {
      const t = performance.now();
      this.tracks_.neighbour(this.neighbourWarm_++ === 0 ? 'music-hot' : 'music-soft');

      return performance.now() - t;
    }

    return 0;
  }
  private neighbourWarm_ = 0;

  /** The term a station renders with now (end of the last block), dB. */
  termDbOf(id: string): number {
    return this.stations_.find((s) => s.tx.id === id)?.termDb ?? 0;
  }

  /**
   * Term at the start and end of a block of n samples, dB, advancing the ramp (linear in dB over ANTENNA_RAMP_S of stream
   * time, a function of the sample count only, so a fixed seed and bench history give the same samples).
   */
  private termSpan_(st: StationState, n: number, rateHz: number): [number, number] {
    if (st.rampPending) {
      st.rampPending = false;
      st.rampTotal = Math.max(1, Math.round(ANTENNA_RAMP_S * rateHz));
    }
    if (st.termDb === st.targetDb) {
      return [st.termDb, st.termDb];
    }
    const at = (done: number): number => st.rampFromDb + (st.targetDb - st.rampFromDb) * Math.min(1, done / st.rampTotal);
    const t0 = at(st.rampDone);
    st.rampDone += n;
    st.termDb = st.rampDone >= st.rampTotal ? st.targetDb : at(st.rampDone);

    return [t0, st.termDb];
  }

  /** Builds what a block at `rateHz` needs ahead of time, so the first block does not stall. */
  prepare(rateHz: number): void {
    if (this.ambient_) {
      this.ambientLoops_ = {
        rateHz,
        noise: cachedLoop(`amb ${this.seed_} ${rateHz}`, () => ambientNoiseLoop(rateHz, hash32(this.seed_, 0, 61))),
      };
    }
    for (let s = 0; s < this.stations_.length; s++) {
      const st = this.stations_[s] as StationState;
      if (st.tx.digitalSidebands && rateHz >= DIGITAL_SIDEBAND_MIN_RATE_HZ) {
        this.sidebandLoop_(st, s, rateHz);
      }
    }
  }

  /**
   * The antenna term the background sees at `frequencyHz`, dB: the stations' own terms, interpolated in log frequency
   * between the broadcast group (power mean, at the mean frequency of the wide FM stations) and the narrowband
   * group (power mean, at its mean frequency) and held outside. The bench's antenna and feed model therefore decides it
   * exactly as it decides the stations (a missing antenna sends every term to about -60 dB, so the external
   * noise leaves with it and the receiver's own noise stays). Before any table the default-bench mean applies.
   */
  ambientTermDb(frequencyHz: number): number {
    if (!this.termsSet_) {
      return AMBIENT_DEFAULT_TERM_DB;
    }
    const groups: { f: number; p: number; c: number }[] = [
      { f: 0, p: 0, c: 0 },
      { f: 0, p: 0, c: 0 },
    ];
    for (const st of this.stations_) {
      const g = groups[st.tx.kind === 'nfm' ? 1 : 0] as { f: number; p: number; c: number };
      g.f += Math.log(st.tx.frequencyHz);
      g.p += 10 ** (st.targetDb / 10);
      g.c++;
    }
    const pts = groups
      .filter((g) => g.c > 0)
      .map((g) => ({ lf: g.f / g.c, db: 10 * Math.log10(g.p / g.c) }))
      .sort((a, b) => a.lf - b.lf);
    if (pts.length === 0) {
      return AMBIENT_DEFAULT_TERM_DB;
    }
    const lf = Math.log(frequencyHz);
    const first = pts[0] as { lf: number; db: number };
    const last = pts[pts.length - 1] as { lf: number; db: number };
    if (pts.length === 1 || lf <= first.lf) {
      return first.db;
    }
    if (lf >= last.lf) {
      return last.db;
    }

    return first.db + ((last.db - first.db) * (lf - first.lf)) / (last.lf - first.lf);
  }

  /** The antenna-port background for this block: external noise (white, shaped by the passband curve) and the weak signals. */
  private renderAmbient_(out: Float32Array, n: number, startSample: number, centreHz: number, rateHz: number): void {
    const loops = this.ambientLoops_;
    if (!loops || loops.rateHz !== rateHz) {
      return;
    }
    const dbToAmp = (dbm: number): number => 10 ** ((dbm - SCENE_FULL_SCALE_DBM) / 20);
    const termEnd = this.ambientTermDb(centreHz);
    const termStart = this.ambientPrevDb_ ?? termEnd;
    this.ambientPrevDb_ = termEnd;
    // Density to per-sample power: E|x|^2 = density * sample rate (amplitude 1.0 is 0 dBm)
    const perSample = (term: number): number => dbToAmp(ambientDensityDbmPerHz(centreHz, term) + 10 * Math.log10(rateHz));
    const a0 = perSample(termStart);
    const a1 = perSample(termEnd);
    this.addLoop_(out, loops.noise, AMBIENT_LOOP_LENGTH, n, startSample, 0, rateHz, a0, (a1 - a0) / n, this.seed_ ^ 0x6e6f6973 ^ this.sessionKey_);
    this.renderBackground_(out, n, startSample, centreHz, rateHz);
  }

  /** The seeded plan of neighbours, carriers and spurs (null when the background is off). */
  get backgroundPlan(): BackgroundPlan | null {
    return this.background_;
  }

  /** Adds a complex tone at offset `fo` from the centre, amplitude a0 to a1 over the block, phase from the absolute sample index. */
  private addTone_(out: Float32Array, n: number, startSample: number, fo: number, rateHz: number, a0: number, a1: number): void {
    const fi = Math.round(fo);
    const ff = fo - fi;
    const ri = Math.round(rateHz);
    const cyc = (fi * (startSample % ri)) / ri + (ff * startSample) / rateHz;
    const ang0 = 2 * Math.PI * (cyc - Math.floor(cyc));
    let wr = Math.cos(ang0);
    let wi = Math.sin(ang0);
    const dAng = (2 * Math.PI * fo) / rateHz;
    const cr = Math.cos(dAng);
    const ci = Math.sin(dAng);
    const da = (a1 - a0) / n;
    for (let j = 0; j < n; j++) {
      const a = a0 + da * j;
      out[2 * j] = (out[2 * j] as number) + a * wr;
      out[2 * j + 1] = (out[2 * j + 1] as number) + a * wi;
      const nr = wr * cr - wi * ci;
      wi = wr * ci + wi * cr;
      wr = nr;
    }
  }

  private readonly carrierState_ = new Map<string, { pn: number; rng: number }>();

  /**
   * An external narrow carrier: a tone whose frequency wanders (sinusoidal, `driftRateHzPerS` at its fastest) and whose phase
   * diffuses (a Lorentzian line of `linewidthHz`, phase carried from block to block), so it is a line of finite width that
   * leans slowly, not a perfect constant line.
   */
  private addCarrier_(out: Float32Array, n: number, startSample: number, c: NarrowCarrier, fo: number, rateHz: number, a0: number, a1: number): void {
    let st = this.carrierState_.get(c.id);
    if (!st) {
      st = { pn: 0, rng: (Math.imul(c.frequencyHz | 0, 0x9e3779b1) ^ this.seed_) >>> 0 || 1 };
      this.carrierState_.set(c.id, st);
    }
    const w = (2 * Math.PI) / c.driftPeriodS;
    const amp = c.driftRateHzPerS / w;
    const t0 = startSample / rateHz;
    const t1 = t0 + n / rateHz;
    const f0 = fo + amp * Math.sin(w * t0 + c.driftPhaseRad);
    const f1 = fo + amp * Math.sin(w * t1 + c.driftPhaseRad);
    const fi = Math.round(fo);
    const ri = Math.round(rateHz);
    const cyc = (fi * (startSample % ri)) / ri + ((fo - fi) * startSample) / rateHz - (amp / w) * (Math.cos(w * t0 + c.driftPhaseRad) - Math.cos(c.driftPhaseRad));
    let ang = 2 * Math.PI * (cyc - Math.floor(cyc));
    const sd = Math.sqrt((2 * Math.PI * c.linewidthHz) / rateHz) * Math.sqrt(12);
    const da = (a1 - a0) / n;
    let rng = st.rng;
    let pn = st.pn;
    for (let j = 0; j < n; j++) {
      rng ^= rng << 13;
      rng ^= rng >>> 17;
      rng ^= rng << 5;
      rng >>>= 0;
      pn += sd * (rng / 4294967296 - 0.5);
      const a = a0 + da * j;
      const ph = ang + pn;
      out[2 * j] = (out[2 * j] as number) + a * Math.cos(ph);
      out[2 * j + 1] = (out[2 * j + 1] as number) + a * Math.sin(ph);
      ang += (2 * Math.PI * (f0 + ((f1 - f0) * j) / n)) / rateHz;
    }
    st.rng = rng;
    st.pn = pn;
  }

  /** Amplitude of a line that stands `excessDb` over the noise of the display bin at `densityDbmPerHz`, scene units. */
  private lineAmp_(densityDbmPerHz: number, excessDb: number): number {
    const binDbm = densityDbmPerHz + 10 * Math.log10(FEATURE_BIN_HZ);

    return 10 ** ((binDbm + 10 * Math.log10(10 ** (excessDb / 10) - 1) - SCENE_FULL_SCALE_DBM) / 20);
  }

  /** Neighbour stations, external narrow carriers and receiver-internal spurs (sim-background.ts). */
  private renderBackground_(out: Float32Array, n: number, startSample: number, centreHz: number, rateHz: number): void {
    const plan = this.background_;
    if (!plan) {
      return;
    }
    const t0 = startSample / rateHz;
    const t1 = (startSample + n) / rateHz;
    const gated = (g: Intermittent, amp: number): [number, number] => [amp * gateAt(g, t0), amp * gateAt(g, t1)];
    for (const c of plan.carriers) {
      const fo = c.frequencyHz - centreHz;
      if (Math.abs(fo) > rateHz / 2) {
        continue;
      }
      const amp = this.lineAmp_(ambientDensityDbmPerHz(c.frequencyHz, this.ambientTermDb(c.frequencyHz)), c.excessDb);
      const [g0, g1] = gated(c, amp);
      if (g0 > 0 || g1 > 0) {
        this.addCarrier_(out, n, startSample, c, fo, rateHz, g0, g1);
      }
    }
    // Internal spurs: offsets from the capture centre (scaled with the rate), referred to the default antenna term
    for (const sp of plan.spurs) {
      const fo = (sp.offsetHz * rateHz) / SPUR_REFERENCE_RATE_HZ;
      const amp = this.lineAmp_(ambientDensityDbmPerHz(centreHz, AMBIENT_DEFAULT_TERM_DB), sp.excessDb);
      const [g0, g1] = gated(sp, amp);
      if (g0 > 0 || g1 > 0) {
        this.addTone_(out, n, startSample, fo, rateHz, g0, g1);
      }
    }
    for (const nb of plan.neighbours) {
      this.renderNeighbour_(nb, out, n, startSample, centreHz, rateHz);
    }
  }

  /**
   * One distant FM neighbour: a mono programme (the shared neighbour loop, two read heads at their own playback rates
   * that crossfade slowly), a pilot, 75 kHz deviation, its own multipath rays, a slow level fade. Cheaper than a station of the scene
   * (linear interpolation, no hiss, no RDS, no schedule).
   */
  private renderNeighbour_(nb: Neighbour, out: Float32Array, n: number, startSample: number, centreHz: number, rateHz: number): void {
    const fo = nb.frequencyHz - centreHz;
    let st = this.neighbourState_.get(nb.id);
    // Neighbours that would stand under the floor (excess below NEIGHBOUR_RENDER_MIN_DB) are not rendered: they add under half a dB
    if (nb.excessDb < NEIGHBOUR_RENDER_MIN_DB || Math.abs(fo) > rateHz / 2 + RENDER_MARGIN_HZ) {
      if (st) {
        st.live = false;
      }

      return;
    }
    if (this.deferBuild_ && !this.tracks_.hasNeighbour(nb.kind)) {
      return;
    }
    if (!st) {
      st = { phase: 0, pilot: 0, live: false, channel: new MultipathChannel(raysFor(this.seed_, 5000 + (nb.key % 100000)), 2_048_000) };
      this.neighbourState_.set(nb.id, st);
    }
    if (!st.live) {
      st.phase = unit(this.seed_, nb.key % 100000, 98);
      st.pilot = unit(this.seed_, nb.key % 100000, 97);
      st.channel.reset();
      const tb = performance.now();
      this.tracks_.neighbour(nb.kind);
      const built = performance.now() - tb;
      if (built > 2) {
        this.buildMs_ += built;
      }
    }
    st.live = true;
    const prog = this.tracks_.neighbour(nb.kind).mid;
    const L = prog.length;
    const stepBase = WFM_TRACK_RATE_HZ / rateHz;
    const t0 = startSample / rateHz;
    const t1 = (startSample + n) / rateHz;
    const term = this.ambientTermDb(nb.frequencyHz);
    const level = (t: number): number =>
      KT0_PLUS_FA(nb.frequencyHz) + 10 * Math.log10(NEIGHBOUR_BAND_HZ) + nb.excessDb + term + nb.fadeDepthDb * Math.sin((2 * Math.PI * t) / nb.fadePeriodS + nb.fadePhaseRad);
    const dbToAmp = (dbm: number): number => 10 ** ((dbm - SCENE_FULL_SCALE_DBM) / 20);
    const a0 = dbToAmp(level(t0));
    const da = (dbToAmp(level(t1)) - a0) / n;
    const sessionPos = this.sessionKey_ === 0 ? 0 : (this.sessionKey_ % 1_000_000) * 7.3;
    const c0 = startSample * stepBase + sessionPos;
    let pA = (((nb.startA * L + c0 * nb.rateA) % L) + L) % L;
    let pB = (((nb.startB * L + c0 * nb.rateB) % L) + L) % L;
    const stepA = stepBase * nb.rateA;
    const stepB = stepBase * nb.rateB;
    const wMix = (t: number): number => 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / nb.fadeMixPeriodS + nb.fadeMixPhase);
    let w = wMix(t0);
    const dw = (wMix(t1) - w) / n;
    const foCycles = fo / rateHz;
    const devCycles = 75_000 / rateHz;
    const pilotStep = PILOT_HZ / rateHz;
    // The neighbour's programme gets louder and quieter in passages, so its occupied width moves (sim-tells-5: at a fixed
    // 0.88 a strong distant station stood at the view centre of an empty channel as a rectangle whose edges did not move)
    const prog0 = 0.88 * 10 ** (neighbourLevelDb(nb.key, t0) / 20);
    const dProg = (0.88 * 10 ** (neighbourLevelDb(nb.key, t1) / 20) - prog0) / n;
    let audioScale = prog0;
    if (this.tmp_.length < 2 * n) {
      this.tmp_ = new Float32Array(2 * n);
    }
    const dst = this.tmp_;
    let phase = st.phase;
    let pilot = st.pilot;
    for (let j = 0; j < n; j++) {
      const v = (1 - w) * linearAt(prog, pA) + w * linearAt(prog, pB);
      audioScale += dProg;
      let m = audioScale * v + nb.pilotInjection * (COS[(((pilot - 0.25 + 1) % 1) * LUT_SIZE) | 0] as number);
      if (m > 1) {
        m = 1;
      } else if (m < -1) {
        m = -1;
      }
      pilot += pilotStep;
      if (pilot >= 1) {
        pilot -= 1;
      }
      phase += foCycles + devCycles * m;
      phase -= Math.floor(phase);
      const k = (phase * LUT_SIZE) | 0;
      const a = a0 + da * j;
      dst[2 * j] = a * (COS[k] as number);
      dst[2 * j + 1] = a * (COS[(k + 3 * (LUT_SIZE >> 2)) & (LUT_SIZE - 1)] as number);
      pA += stepA;
      if (pA >= L) {
        pA -= L;
      }
      pB += stepB;
      if (pB >= L) {
        pB -= L;
      }
      w += dw;
    }
    st.phase = phase;
    st.pilot = pilot;
    if (nb.excessDb < NEIGHBOUR_MULTIPATH_MIN_DB) {
      // Weak neighbours show no fine structure above the noise: the direct ray only
      for (let i = 0; i < 2 * n; i++) {
        out[i] = (out[i] as number) + (dst[i] as number);
      }
    } else {
      st.channel.apply(dst, out, n, t0, this.ambientTermDb(nb.frequencyHz));
    }
  }

  private sidebandLoop_(st: StationState, index: number, rateHz: number): Float32Array {
    let loop = st.sidebands.get(rateHz);
    if (!loop) {
      loop = cachedSideband(this.seed_, index, rateHz, st.tx.sidebandDbc?.lower ?? st.tells.sidebandLowerDbc, st.tx.sidebandDbc?.upper ?? st.tells.sidebandUpperDbc);
      st.sidebands.set(rateHz, loop);
    }

    return loop;
  }

  get transmitters(): readonly { tx: VirtualTransmitter; tells: TransmitterTells }[] {
    return this.stations_;
  }

  /**
   * Adds the scene for samples [startSample, startSample + n) into `out` (interleaved I/Q, length 2n; not cleared
   * here), tuned to `centreHz` at `rateHz`.
   */
  render(out: Float32Array, n: number, startSample: number, centreHz: number, rateHz: number): void {
    if (this.ambient_) {
      this.renderAmbient_(out, n, startSample, centreHz, rateHz);
    }
    for (let s = 0; s < this.stations_.length; s++) {
      const st = this.stations_[s] as StationState;
      const { tx, tells } = st;
      const carrierHz = tx.frequencyHz + tells.carrierOffsetHz;
      const fo = carrierHz - centreHz;
      if (Math.abs(fo) > rateHz / 2 + RENDER_MARGIN_HZ) {
        st.live = false;
        continue;
      }
      if (!st.live) {
        if (!this.ensureBuilt_(st)) {
          // Its programme is still being built in the builder worker (the first seconds of a session): the stream goes on
          // without it, and it fades in when it arrives (sim-tells-6: building here stopped the stream for up to 3.8 s)
          st.waiting = true;
          continue;
        }
        // Coming into view: a seeded starting phase, so the block is a function of the tuning history only
        st.phase = unit(this.seed_, s, 99);
        // Nobody heard it ramp: it comes into view at its target
        st.termDb = st.targetDb;
        st.rampPending = false;
        st.channel?.reset();
        if (st.waiting) {
          st.waiting = false;
          st.rampFromDb = st.targetDb - 40;
          st.termDb = st.rampFromDb;
          st.rampDone = 0;
          st.rampPending = true;
        }
      }
      st.live = true;
      // One ramp step per block, shared by the carrier and its sidebands
      const term = this.termSpan_(st, n, rateHz);
      const chan = st.channel;
      let dst = out;
      if (chan) {
        // Through the channel: the station (carrier and sidebands) is rendered alone, then summed with its delayed rays
        if (this.tmp_.length < 2 * n) {
          this.tmp_ = new Float32Array(2 * n);
        }
        dst = this.tmp_;
        dst.fill(0, 0, 2 * n);
      }
      this.renderStation_(st, dst, n, startSample, fo, rateHz, term);
      if (tx.digitalSidebands && rateHz >= DIGITAL_SIDEBAND_MIN_RATE_HZ) {
        this.renderSidebands_(st, s, dst, n, startSample, fo, rateHz, term);
      }
      chan?.apply(dst, out, n, startSample / rateHz, term[1]);
    }
  }

  /**
   * Adds the digital sideband look-alike: the stored noise loop (built at this sample rate, so it is read without
   * interpolation) rotated to the station's carrier and scaled to its level, the carrier amplitude times the dBc level
   * already built into the loop.
   */
  private renderSidebands_(st: StationState, index: number, out: Float32Array, n: number, startSample: number, fo: number, rateHz: number, term: readonly [number, number]): void {
    const { tx, tells } = st;
    const loop = this.sidebandLoop_(st, index, rateHz);
    const len = DIGITAL_SIDEBAND_LOOP_LENGTH;
    const t0 = startSample / rateHz;
    const t1 = (startSample + n) / rateHz;
    // The single amplitude point: isotropic level + slow level variation + the bench's antenna term (start and end of the block)
    const amp = (db: number): number => 10 ** ((tx.levelDbm - SCENE_FULL_SCALE_DBM + db) / 20);
    const a0 = amp(wobbleDb(tells, t0) + term[0]);
    const da = (amp(wobbleDb(tells, t1) + term[1]) - a0) / n;
    this.addLoop_(out, loop, len, n, startSample, fo, rateHz, a0, da, this.seed_ + 7919 * index + this.sessionKey_);
  }

  /**
   * Adds `a` (linear from a0 to a0 + da * n) times a stored noise loop, rotated by `fo` Hz, to `out`. The loop is a noise store,
   * read from a seeded new position in every segment of SIDEBAND_SEGMENT_SAMPLES samples of the stream (a function of the
   * absolute sample index and `key` only, so blocks of any size give the same samples).
   */
  private addLoop_(out: Float32Array, loop: Float32Array, len: number, n: number, startSample: number, fo: number, rateHz: number, a0: number, da: number, key: number): void {
    // Rotation to the carrier, from the absolute sample index: integer and fractional Hz apart, so that long runs keep precision
    const fi = Math.round(fo);
    const ff = fo - fi;
    const ri = Math.round(rateHz);
    const cyc = (fi * (startSample % ri)) / ri + (ff * startSample) / rateHz;
    const ang0 = 2 * Math.PI * (cyc - Math.floor(cyc));
    let wr = Math.cos(ang0);
    let wi = Math.sin(ang0);
    const dAng = (2 * Math.PI * fo) / rateHz;
    const cr = Math.cos(dAng);
    const ci = Math.sin(dAng);
    // The loop is a noise store, read from a seeded new position in every segment of SIDEBAND_SEGMENT_SAMPLES samples of the
    // stream (a function of the absolute sample index only, so blocks of any size give the same samples): the sideband never
    // repeats, so no row of the waterfall repeats an earlier one and the spectrum has no lines
    let g = startSample;
    let j = 0;
    while (j < n) {
      const seg = Math.floor(g / SIDEBAND_SEGMENT_SAMPLES);
      const inSeg = g - seg * SIDEBAND_SEGMENT_SAMPLES;
      const count = Math.min(n - j, SIDEBAND_SEGMENT_SAMPLES - inSeg);
      let idx = (hash32(key, seg % 2147483647, 97) + inSeg) % len;
      for (let c = 0; c < count; c++, j++) {
        const xr = loop[2 * idx] as number;
        const xi = loop[2 * idx + 1] as number;
        const a = a0 + da * j;
        out[2 * j] = (out[2 * j] as number) + a * (xr * wr - xi * wi);
        out[2 * j + 1] = (out[2 * j + 1] as number) + a * (xr * wi + xi * wr);
        const nr = wr * cr - wi * ci;
        wi = wr * ci + wi * cr;
        wr = nr;
        if (++idx === len) {
          idx = 0;
        }
      }
      g += count;
    }
  }

  private renderStation_(st: StationState, out: Float32Array, n: number, startSample: number, fo: number, rateHz: number, term: readonly [number, number]): void {
    const { tx, tells } = st;
    const clock = 1 + tells.clockPpm * 1e-6;
    const t0 = startSample / rateHz;
    const t1 = (startSample + n) / rateHz;
    // The single amplitude point: isotropic level + slow level variation + the bench's antenna term (start and end of the block)
    const amp = (db: number): number => 10 ** ((tx.levelDbm - SCENE_FULL_SCALE_DBM + db) / 20);
    const a0 = amp(wobbleDb(tells, t0) + term[0]);
    const da = (amp(wobbleDb(tells, t1) + term[1]) - a0) / n;
    const foCycles = fo / rateHz;
    const devCycles = tx.deviationHz / rateHz;
    let phase = st.phase;
    if (tx.kind === 'nfm') {
      const track = this.tracks_.nfm;
      const step = (this.tracks_.nfmRateHz / rateHz) * clock;
      let p = (tx.programmeOffsetS * this.tracks_.nfmRateHz + startSample * step) % track.length;
      for (let j = 0; j < n; j++) {
        phase += foCycles + devCycles * cubicAt(track, p);
        phase -= Math.floor(phase);
        const k = (phase * LUT_SIZE) | 0;
        const a = a0 + da * j;
        out[2 * j] = (out[2 * j] as number) + a * (COS[k] as number);
        out[2 * j + 1] = (out[2 * j + 1] as number) + a * (COS[(k + 3 * (LUT_SIZE >> 2)) & (LUT_SIZE - 1)] as number);
        p += step;
        if (p >= track.length) {
          p -= track.length;
        }
      }
      st.phase = phase;

      return;
    }
    const prog = tx.programme ? this.tracks_.programme(tx.programme, tx.kind === 'wfm-stereo', tx.id) : null;
    const track = prog ? prog.mid : this.tracks_.wfm;
    const side = prog && tx.kind === 'wfm-stereo' ? prog.side : null;
    const pilotInj = tx.kind === 'wfm-stereo' ? (tx.pilotInjection ?? tells.pilotInjection) : 0;
    const hiss = st.hiss as Float32Array;
    const hissAmp = 10 ** (tells.hissDb / 20);
    const mpx = st.multiplex as Float32Array;
    const mpxAmp = 10 ** (tells.multiplexDb / 20);
    const rds = st.rdsLoop;
    const rdsInj = rds ? (tx.rds?.injection ?? 0) : 0;
    // Programme scaled so that audio + pilot + RDS peaks stay within the peak deviation (the stations' limiter)
    const audioScale = 1 - pilotInj - rdsInj;
    const step = (WFM_TRACK_RATE_HZ / rateHz) * clock;
    // Composite time in track samples at 192 kHz, from the absolute sample index (no accumulated drift)
    const c0 = (tx.programmeOffsetS + st.sessionS) * WFM_TRACK_RATE_HZ + startSample * step;
    // The programme starts at a seeded point and plays a few percent fast or slow; pilot and RDS keep the station clock
    const shift = tells.programmeShift * track.length;
    let p = (c0 * tells.audioRate + shift) % track.length;
    const audioStep = step * tells.audioRate;
    // A station with a schedule (sim-programme-schedule.ts) plays loop A, loop B and talk breaks by a seeded plan over absolute time
    const plan = prog && tx.programme && prog.alt && prog.scheduleSeed !== undefined ? prog : null;
    const trackB = plan?.alt?.mid ?? null;
    const sideB = plan?.alt && side ? plan.alt.side : null;
    const trackC = plan?.talk ?? null;
    const gains0 = plan && tx.programme ? scheduleGains(tx.programme, plan.scheduleSeed as number, c0 / WFM_TRACK_RATE_HZ) : { a: 1, b: 0, c: 0 };
    const gains1 = plan && tx.programme ? scheduleGains(tx.programme, plan.scheduleSeed as number, (c0 + n * step) / WFM_TRACK_RATE_HZ) : { a: 1, b: 0, c: 0 };
    const onA = gains0.a > 1e-4 || gains1.a > 1e-4;
    const onB = trackB !== null && (gains0.b > 1e-4 || gains1.b > 1e-4);
    const onC = trackC !== null && (gains0.c > 1e-4 || gains1.c > 1e-4);
    let ga = gains0.a;
    let gb = gains0.b;
    let gc = gains0.c;
    const dga = (gains1.a - gains0.a) / n;
    const dgb = (gains1.b - gains0.b) / n;
    const dgc = (gains1.c - gains0.c) / n;
    const wrapLen = (x: number, len: number): number => ((x % len) + len) % len;
    let pB = trackB ? wrapLen(c0 * tells.audioRate + wrapLen(tells.programmeShift * 1.618 + 0.3, 1) * trackB.length, trackB.length) : 0;
    let pC = trackC ? wrapLen(c0 * tells.audioRate + wrapLen(tells.programmeShift * 2.718 + 0.6, 1) * trackC.length, trackC.length) : 0;
    let h = c0 % HISS_LOOP_LENGTH;
    // Pilot phase in cycles: 19 kHz on the station's own clock, so pilot, audio and RDS move together
    const pilotStep = (step * PILOT_HZ) / WFM_TRACK_RATE_HZ;
    let pilot = (c0 * PILOT_HZ) / WFM_TRACK_RATE_HZ;
    pilot -= Math.floor(pilot);
    const rdsStep = (step * RDS_RATE_HZ) / WFM_TRACK_RATE_HZ;
    let r = rds ? ((c0 * RDS_RATE_HZ) / WFM_TRACK_RATE_HZ) % rds.length : 0;
    for (let j = 0; j < n; j++) {
      let v = 0;
      if (onA) {
        v += ga * cubicAt(track, p);
      }
      if (onB) {
        v += gb * cubicAt(trackB as Float32Array, pB);
      }
      if (onC) {
        v += gc * cubicAt(trackC as Float32Array, pC);
      }
      let m = audioScale * (v + hissAmp * linearAt(hiss, h) + mpxAmp * linearAt(mpx, h));
      h += step;
      if (h >= HISS_LOOP_LENGTH) {
        h -= HISS_LOOP_LENGTH;
      }
      if (side) {
        // L-R on the 38 kHz suppressed-carrier subcarrier: sin(2 x pilot phase), locked to the pilot
        const sv = (onA ? ga * cubicAt(side, p) : 0) + (onB && sideB ? gb * cubicAt(sideB, pB) : 0);
        m += audioScale * sv * (COS[(((2 * pilot - 0.25 + 2) % 1) * LUT_SIZE) | 0] as number);
      }
      if (pilotInj > 0) {
        // sin = cos(x - 1/4 cycle)
        m += pilotInj * (COS[(((pilot - 0.25 + 1) % 1) * LUT_SIZE) | 0] as number);
        pilot += pilotStep;
        if (pilot >= 1) {
          pilot -= 1;
        }
      }
      if (rds) {
        m += cubicAt(rds, r);
        r += rdsStep;
        if (r >= rds.length) {
          r -= rds.length;
        }
      }
      // The stations' peak limiter: the composite never leaves +-1, so the deviation stays inside the peak deviation
      if (m > 1) {
        m = 1;
      } else if (m < -1) {
        m = -1;
      }
      phase += foCycles + devCycles * m;
      phase -= Math.floor(phase);
      const k = (phase * LUT_SIZE) | 0;
      const a = a0 + da * j;
      out[2 * j] = (out[2 * j] as number) + a * (COS[k] as number);
      out[2 * j + 1] = (out[2 * j + 1] as number) + a * (COS[(k + 3 * (LUT_SIZE >> 2)) & (LUT_SIZE - 1)] as number);
      p += audioStep;
      if (p >= track.length) {
        p -= track.length;
      }
      if (trackB) {
        pB += audioStep;
        if (pB >= trackB.length) {
          pB -= trackB.length;
        }
      }
      if (trackC) {
        pC += audioStep;
        if (pC >= trackC.length) {
          pC -= trackC.length;
        }
      }
      ga += dga;
      gb += dgb;
      gc += dgc;
    }
    st.phase = phase;
  }
}
