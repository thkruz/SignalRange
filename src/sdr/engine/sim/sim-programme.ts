/**
 * Programme material for the simulated radio's virtual transmitters, built once from one decoded clip.
 *
 * - `wfm`: the broadcast-FM audio part of the composite (75 us pre-emphasis, 15 kHz low-pass, made seamless for looping
 *   by rftk `stereoMultiplex` with the pilot off) at 192 kHz, peak-normalised to 1. Every broadcast station reads the
 *   same track at its own offset and its own clock, so their programmes differ in time.
 * - `nfm`: the amateur voice track at 48 kHz (300 to 3000 Hz, peak 1), followed by silence up to the bulletin period.
 * - RDS loops per station (rftk `rdsBaseband`) at RDS_RATE_HZ, made one whole number of bit periods and group cycles
 *   long so that the 57 kHz carrier and the bit clock run on across the loop join.
 *
 * Receive only: this produces numbers for the simulated receiver and touches no radio.
 */
import { type RdsStation, rdsBaseband, rdsGroups, stereoLoopQuantum, stereoMultiplex } from '@rftk/signal-synth';
import { buildStationProgramme, type ProgrammeFormat, type StationProgramme, stationProcessing } from './sim-programme-formats';
import { unitHash } from './sim-programme-schedule';

/** Rate of the shared broadcast audio track, Hz. */
export const WFM_TRACK_RATE_HZ = 192_000;
/** Rate of the RDS loops, Hz: the lowest whole rate above the encoder's limit (2 x 59.4 kHz) that keeps a bit a whole number of samples every 19 bits. */
export const RDS_RATE_HZ = 120_000;
/** RDS bit rate, Hz (57 kHz / 48). */
const RDS_BIT_HZ = 1187.5;

/** Length of each station's second loop, s (the first is 16 s; the two never line up within a practical time). */
const ALT_LOOP_S = 9.6;
/** Length of a neighbour programme loop (mono, one per music kind), s. */
const NEIGHBOUR_LOOP_S = 10;

/** FNV-1a of a station name, the seed of its programme. */
function stringSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }

  return h;
}

export interface ProgrammeClip {
  samples: Float32Array;
  audioRateHz: number;
}

export interface ProgrammeTracks {
  wfm: Float32Array;
  /** A broadcast station's processed programme (mid and side at WFM_TRACK_RATE_HZ), built on first use and kept. */
  programme(format: ProgrammeFormat, stereo: boolean, variant?: string): StationProgramme;
  /** True when that programme is already built (a call to `programme` would return at once). */
  has(format: ProgrammeFormat, stereo: boolean, variant?: string): boolean;
  /** The mono programme the faint neighbour stations carry (sim-background.ts), built on first use and kept. */
  neighbour(kind: 'music-hot' | 'music-soft'): StationProgramme;
  hasNeighbour(kind: 'music-hot' | 'music-soft'): boolean;
  /** Takes a programme built elsewhere (the builder worker, sim-programme-builder.ts): the same as building it here. */
  adopt(format: ProgrammeFormat, stereo: boolean, variant: string | undefined, p: StationProgramme): void;
  adoptNeighbour(kind: 'music-hot' | 'music-soft', p: StationProgramme): void;
  nfm: Float32Array;
  nfmRateHz: number;
}

function peakNormalise(x: Float32Array): Float32Array {
  let peak = 0;
  for (let i = 0; i < x.length; i++) {
    peak = Math.max(peak, Math.abs(x[i] as number));
  }
  if (peak > 0) {
    const k = 1 / peak;
    for (let i = 0; i < x.length; i++) {
      x[i] = (x[i] as number) * k;
    }
  }

  return x;
}

/** Windowed-sinc low-pass taps (Hann), unity DC gain, odd length. */
function lowpassTaps(cutHz: number, rateHz: number, taps: number): Float64Array {
  const h = new Float64Array(taps);
  const m = (taps - 1) / 2;
  const fc = cutHz / rateHz;
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const t = i - m;
    const sinc = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
    h[i] = sinc * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)));
    sum += h[i] as number;
  }
  for (let i = 0; i < taps; i++) {
    h[i] = (h[i] as number) / sum;
  }

  return h;
}

/**
 * Builds the shared tracks. The clip must be at 48 kHz or another rate `stereoMultiplex` accepts (at least 32 kHz).
 * `nfmPeriodS` pads the voice track with silence to the bulletin period (the carrier stays up, as the open-bench
 * transmitter does).
 */
export function buildProgrammeTracks(clip: ProgrammeClip, nfmPeriodS: number): ProgrammeTracks {
  const rate = clip.audioRateHz;
  // The looped composite needs a whole number of pilot periods: trim the clip to the quantum
  const q = stereoLoopQuantum(rate);
  const len = Math.max(q, Math.floor(clip.samples.length / q) * q);
  const audio = new Float32Array(len);
  audio.set(clip.samples.subarray(0, Math.min(len, clip.samples.length)));
  const up = WFM_TRACK_RATE_HZ / rate;
  if (!Number.isInteger(up)) {
    throw new RangeError(`The programme clip rate ${rate} Hz does not divide ${WFM_TRACK_RATE_HZ} Hz`);
  }
  const wfm = peakNormalise(stereoMultiplex(audio, audio, rate, { outputRateHz: WFM_TRACK_RATE_HZ, pilotInjection: 0, loop: true }));
  // Voice: 3 kHz low-pass, then a one-pole high-pass at 300 Hz, peak 1, silence to the period
  const lp = lowpassTaps(3000, rate, 129);
  const voice = new Float32Array(Math.max(len, Math.round(nfmPeriodS * rate)));
  const m = (lp.length - 1) / 2;
  let hpPrevIn = 0;
  let hpPrevOut = 0;
  const a = 1 / (1 + (2 * Math.PI * 300) / rate);
  for (let i = 0; i < len; i++) {
    let acc = 0;
    for (let k = 0; k < lp.length; k++) {
      const j = i + k - m;
      if (j >= 0 && j < len) {
        acc += (lp[k] as number) * (audio[j] as number);
      }
    }
    const out = a * (hpPrevOut + acc - hpPrevIn);
    hpPrevIn = acc;
    hpPrevOut = out;
    voice[i] = out;
  }

  const cache = new Map<string, StationProgramme>();
  const programme = (format: ProgrammeFormat, stereo: boolean, variant?: string): StationProgramme => {
    const key = `${format} ${stereo} ${variant ?? ''}`;
    let p = cache.get(key);
    if (!p) {
      if (variant === undefined) {
        p = buildStationProgramme(format, audio, rate, WFM_TRACK_RATE_HZ, !stereo);
      } else {
        // A named station: its own seed, its own processor setting and stereo width, two loops of different length and a schedule
        const seed = stringSeed(variant);
        const proc = stationProcessing(format, seed);
        p = buildStationProgramme(format, audio, rate, WFM_TRACK_RATE_HZ, !stereo, { seed, preset: proc.preset, width: proc.width });
        const altSeed = (seed ^ 0x5bd1e995) >>> 0;
        const alt = buildStationProgramme(format, audio, rate, WFM_TRACK_RATE_HZ, !stereo, {
          seed: altSeed,
          seconds: ALT_LOOP_S,
          preset: proc.preset,
          width: proc.width,
          musicKind: format === 'talk' ? 'soft' : undefined,
        });
        p.alt = alt;
        p.scheduleSeed = Math.floor(unitHash(seed, 40, 0) * 1e6);
        if (format !== 'talk') {
          p.talk = programme('talk', false).mid;
        }
      }
      cache.set(key, p);
    }

    return p;
  };

  const has = (format: ProgrammeFormat, stereo: boolean, variant?: string): boolean => cache.has(`${format} ${stereo} ${variant ?? ''}`);
  const neighbours = new Map<string, StationProgramme>();
  const neighbour = (kind: 'music-hot' | 'music-soft'): StationProgramme => {
    let p = neighbours.get(kind);
    if (!p) {
      p = buildStationProgramme(kind, audio, rate, WFM_TRACK_RATE_HZ, true, { seed: stringSeed(`neighbour ${kind}`), seconds: NEIGHBOUR_LOOP_S });
      neighbours.set(kind, p);
    }

    return p;
  };

  // Nothing is built here: a station's programme is built when the station first comes into the captured band (SceneRenderer
  // calls `programme` then), so the first picture pays for the stations in it and no others
  const hasNeighbour = (kind: 'music-hot' | 'music-soft'): boolean => neighbours.has(kind);
  const adopt = (format: ProgrammeFormat, stereo: boolean, variant: string | undefined, p: StationProgramme): void => {
    cache.set(`${format} ${stereo} ${variant ?? ''}`, p);
  };
  const adoptNeighbour = (kind: 'music-hot' | 'music-soft', p: StationProgramme): void => {
    neighbours.set(kind, p);
  };

  return { wfm, programme, has, neighbour, hasNeighbour, adopt, adoptNeighbour, nfm: peakNormalise(voice), nfmRateHz: rate };
}

/**
 * One RDS loop for a station: 19 cycles of its group sequence (a bit is 1920/19 samples at 120 kHz, so 19 bits are a
 * whole number of samples, and 48 subcarrier cycles per bit keep the 57 kHz phase continuous at the join). Rendered
 * from absolute sample L so that the pulse tails at the start come from the end of the previous cycle.
 */
export function buildRdsLoop(station: RdsStation, injection: number): Float32Array {
  const bitsPerCycle = rdsGroups(station).length * 104;
  const bits = 19 * bitsPerCycle;
  const samples = Math.round((bits * RDS_RATE_HZ) / RDS_BIT_HZ);

  return rdsBaseband(station, RDS_RATE_HZ, samples / RDS_RATE_HZ, { injection, startSample: samples });
}
