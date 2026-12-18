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
import { buildRdsLoop, type ProgrammeTracks, RDS_RATE_HZ, WFM_TRACK_RATE_HZ } from './sim-programme';

/** Antenna-port level of scene amplitude 1.0, dBm. */
export const SCENE_FULL_SCALE_DBM = 0;
/** A transmitter is rendered when its carrier is within this distance of the band edge, Hz (FM sidebands reach about 100 kHz). */
const RENDER_MARGIN_HZ = 150_000;
const PILOT_HZ = 19_000;

export type VirtualKind = 'wfm-stereo' | 'wfm-mono' | 'nfm';

export interface VirtualTransmitter {
  id: string;
  /** Carrier, Hz, before the per-station offset. */
  frequencyHz: number;
  /** Level at the antenna port, dBm. */
  levelDbm: number;
  kind: VirtualKind;
  /** Peak deviation of the whole composite (or voice), Hz. */
  deviationHz: number;
  /** Where in the programme loop this station starts, seconds. */
  programmeOffsetS: number;
  /** Stereo pilot injection, fraction of the peak deviation (stereo stations). */
  pilotInjection?: number;
  /** RDS for a broadcast station, with its injection (fraction of the peak deviation). */
  rds?: { station: RdsStation; injection: number };
}

/** The seeded imperfections of one transmitter. */
export interface TransmitterTells {
  carrierOffsetHz: number;
  /** Stereo generator (and audio) clock error, ppm: the pilot sits at 19 kHz x (1 + ppm 1e-6). */
  clockPpm: number;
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

  return { carrierOffsetHz: sign(1) * span(2, 15, 90), clockPpm: sign(3) * span(4, 1, 9), wobble };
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
  const a0 = x[(i + L - 1) % L] as number;
  const a1 = x[i % L] as number;
  const a2 = x[(i + 1) % L] as number;
  const a3 = x[(i + 2) % L] as number;

  return a1 + 0.5 * f * (a2 - a0 + f * (2 * a0 - 5 * a1 + 4 * a2 - a3 + f * (3 * (a1 - a2) + a3 - a0)));
}

interface StationState {
  tx: VirtualTransmitter;
  tells: TransmitterTells;
  rdsLoop: Float32Array | null;
  /** Carrier phase, cycles. */
  phase: number;
  /** True when this station was rendered in the previous block. */
  live: boolean;
}

/** Renders a list of virtual transmitters as complex baseband around a tuned centre. */
export class SceneRenderer {
  private readonly stations_: StationState[];

  constructor(
    transmitters: readonly VirtualTransmitter[],
    private readonly tracks_: ProgrammeTracks,
    private readonly seed_: number
  ) {
    this.stations_ = transmitters.map((tx, i) => ({
      tx,
      tells: tellsFor(seed_, i),
      rdsLoop: tx.rds ? buildRdsLoop(tx.rds.station, tx.rds.injection) : null,
      phase: 0,
      live: false,
    }));
  }

  get transmitters(): readonly { tx: VirtualTransmitter; tells: TransmitterTells }[] {
    return this.stations_;
  }

  /**
   * Adds the scene for samples [startSample, startSample + n) into `out` (interleaved I/Q, length 2n; not cleared
   * here), tuned to `centreHz` at `rateHz`.
   */
  render(out: Float32Array, n: number, startSample: number, centreHz: number, rateHz: number): void {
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
        // Coming into view: a seeded starting phase, so the block is a function of the tuning history only
        st.phase = unit(this.seed_, s, 99);
      }
      st.live = true;
      this.renderStation_(st, out, n, startSample, fo, rateHz);
    }
  }

  private renderStation_(st: StationState, out: Float32Array, n: number, startSample: number, fo: number, rateHz: number): void {
    const { tx, tells } = st;
    const clock = 1 + tells.clockPpm * 1e-6;
    const t0 = startSample / rateHz;
    const t1 = (startSample + n) / rateHz;
    const amp = (db: number): number => 10 ** ((tx.levelDbm - SCENE_FULL_SCALE_DBM + db) / 20);
    const a0 = amp(wobbleDb(tells, t0));
    const da = (amp(wobbleDb(tells, t1)) - a0) / n;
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
    const track = this.tracks_.wfm;
    const pilotInj = tx.kind === 'wfm-stereo' ? (tx.pilotInjection ?? 0.09) : 0;
    const rds = st.rdsLoop;
    const rdsInj = rds ? (tx.rds?.injection ?? 0) : 0;
    // Programme scaled so that audio + pilot + RDS peaks stay within the peak deviation (the stations' limiter)
    const audioScale = 1 - pilotInj - rdsInj;
    const step = (WFM_TRACK_RATE_HZ / rateHz) * clock;
    // Composite time in track samples at 192 kHz, from the absolute sample index (no accumulated drift)
    const c0 = tx.programmeOffsetS * WFM_TRACK_RATE_HZ + startSample * step;
    let p = c0 % track.length;
    // Pilot phase in cycles: 19 kHz on the station's own clock, so pilot, audio and RDS move together
    const pilotStep = (step * PILOT_HZ) / WFM_TRACK_RATE_HZ;
    let pilot = (c0 * PILOT_HZ) / WFM_TRACK_RATE_HZ;
    pilot -= Math.floor(pilot);
    const rdsStep = (step * RDS_RATE_HZ) / WFM_TRACK_RATE_HZ;
    let r = rds ? ((c0 * RDS_RATE_HZ) / WFM_TRACK_RATE_HZ) % rds.length : 0;
    for (let j = 0; j < n; j++) {
      let m = audioScale * cubicAt(track, p);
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
      phase += foCycles + devCycles * m;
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
  }
}
