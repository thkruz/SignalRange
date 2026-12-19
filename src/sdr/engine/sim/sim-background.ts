/**
 * What else is on the air in an empty view of the simulated radio (blind trial 3, giveaway 3: the simulated empty band had no
 * features at all; both real empty views had some).
 *
 * Three kinds of feature, each seeded by the scenario seed, none of them part of the sandbox scene:
 *
 *  1. Distant FM neighbours on the 200 kHz raster (87.9 to 107.9 MHz, 101 slots). Each has its own programme (a shared
 *     mono music loop read from its own seeded position at its own playback rate, so no two share a moment), its own
 *     multipath channel and a slow level fade. Level: from 3 dB below to 12 dB above the noise floor of the display (peak of the
 *     occupied band against the floor density), `excess` -1 to 2 dB for 17 percent, 3 to 10 dB for 3 percent, under the floor (not rendered) for the rest (sim-tells-6; before that `-4 + 16 u^10`, and before that `u^3`, a quarter, with occupancy 0.2 to 0.65: blind trial 4 picked an
 *     empty channel, 90.5 MHz, and showed a centred hump; real empty channels seldom do, so a co-channel distant station
 *     that stands out is rare). The chance of
 *     a slot being occupied varies slowly with frequency (clusters of busy and quiet parts of the dial), 0.28 to 0.73 (sim-tells-6 kept it: raising it to 0.5 to 0.9 cost 135 percent more render time on an empty channel). No
 *     neighbour within 380 kHz of a station of the scene (those are the sandbox's own adjacent channels). Their skirts reach
 *     the next 100 to 200 kHz as any FM signal's do.
 *  2. External narrow carriers: unmodulated lines at fixed RF frequencies (pagers, telemetry, a leaky cable TV carrier, a
 *     neighbour's electronics: kinds are not told apart here). 22 candidates in the FM band, 6 in the 2 m band, about 60 percent
 *     present (30 percent in the FM band), 3 to 18 dB over the floor in the display bin. 55 percent are steady; the others come and go with a period of
 *     8 to 40 s and a duty of 30 to 70 percent. They sit at their RF frequency, so they stay put when the tuning changes. Their
 *     level follows the antenna term like the station levels do.
 *  3. Receiver-internal spurs: lines at fixed offsets from the CAPTURE CENTRE (they come from the sample clock and its mixing
 *     products, so they move with the tuning and are the same in every view). Three per radio, from the offsets
 *     +-3 to 11 x fs/32 (192 to 704 kHz at 2.048 MS/s; the offsets scale with the sample rate): a weak close one at 192 kHz (1 to 3 dB),
 *     a stronger far one (4 to 9 dB) and one that comes and goes (3.5 to 6.5 dB). THE OFFSETS ARE ASSUMED, NOT MEASURED on the owner's dongle: the real internal lines of the V3
 *     that are known (the DC spike, a 446.4 MHz line) are in the front end already. Their level is referred to the default antenna term,
 *     so removing the antenna does not remove them and the front-end gain moves them with the floor.
 *
 * "Above the floor" here is above the antenna-port noise density of sim-ambient.ts in the display bin (977 Hz); the displayed
 * floor also holds the receiver's own noise, which at low gain makes the displayed excess a few dB smaller.
 *
 * Receive only; the numbers are for the simulated receiver and are tuned to the real empty views of the third trial, not measured.
 */
import { unitHash } from './sim-programme-schedule';

export type NeighbourKind = 'music-hot' | 'music-soft';

export interface Neighbour {
  id: string;
  frequencyHz: number;
  /** Peak density of the band over the floor density, dB (negative: below the floor, only its skirts and pilot show). */
  excessDb: number;
  kind: NeighbourKind;
  /** Programme read heads: start (fraction of loop), playback-rate error (ratio about 1), for two heads that crossfade slowly. */
  startA: number;
  startB: number;
  rateA: number;
  rateB: number;
  fadeMixPeriodS: number;
  fadeMixPhase: number;
  /** Slow level fade, dB depth, period s, phase rad. */
  fadeDepthDb: number;
  fadePeriodS: number;
  fadePhaseRad: number;
  pilotInjection: number;
  /** Seeded key of the multipath rays and the noise. */
  key: number;
}

export interface Intermittent {
  /** Always on when true. */
  steady: boolean;
  periodS: number;
  /** Fraction of the period that it is on. */
  duty: number;
  phaseS: number;
  /** Length of the fade in and out, s (default 0.25). */
  edgeS?: number;
}

export interface NarrowCarrier extends Intermittent {
  id: string;
  frequencyHz: number;
  excessDb: number;
  /** Peak drift rate, Hz per second (a sinusoidal wander of the frequency), the wander's period s and phase rad. */
  driftRateHzPerS: number;
  driftPeriodS: number;
  driftPhaseRad: number;
  /** Width of the line (phase diffusion), Hz. */
  linewidthHz: number;
  /** Family line: the id of the main line it belongs to (a related line some kHz away). */
  familyOf?: string;
}

export interface Spur extends Intermittent {
  id: string;
  /** Offset from the capture centre at the reference rate, Hz (scaled with the sample rate). */
  offsetHz: number;
  excessDb: number;
}

export interface BackgroundPlan {
  neighbours: Neighbour[];
  carriers: NarrowCarrier[];
  spurs: Spur[];
}

/** Rate at which the spur offsets are defined, S/s. */
export const SPUR_REFERENCE_RATE_HZ = 2_048_000;
export const NEIGHBOUR_RASTER_HZ = 200_000;
export const NEIGHBOUR_FIRST_HZ = 87_900_000;
export const NEIGHBOUR_SLOTS = 101;
/** Width the neighbour's power is spread over for the peak-density figure, Hz. */
export const NEIGHBOUR_BAND_HZ = 150_000;
/** No neighbour closer than this to a station of the scene, Hz. */
const NEIGHBOUR_CLEAR_HZ = 380_000;
const CARRIER_CANDIDATES_FM = 22;
/** Chance that a carrier candidate is present, FM band and 2 m band. */
const CARRIER_PRESENCE_FM = 0.3;
const CARRIER_PRESENCE_2M = 0.6;
const CARRIER_CANDIDATES_2M = 6;
const CARRIER_CLEAR_HZ = 25_000;
/** Bin width the "above the floor" figures refer to (the display's 977 Hz bin), Hz. */
export const FEATURE_BIN_HZ = 977;

/** Is the feature on at stream time `tS`? 0 to 1, with 0.25 s edges so a gate does not click. */
export function gateAt(g: Intermittent, tS: number): number {
  if (g.steady) {
    return 1;
  }
  const x = (((tS + g.phaseS) % g.periodS) + g.periodS) % g.periodS;
  const on = g.duty * g.periodS;
  const edge = Math.min(g.edgeS ?? 0.25, on / 2);
  if (x < on) {
    return Math.min(1, x / edge, (on - x) / edge);
  }

  return 0;
}

/** The seeded plan of neighbours, narrow carriers and internal spurs. `occupiedHz` are the carriers of the scene. */
export function backgroundPlan(seed: number, occupiedHz: readonly number[]): BackgroundPlan {
  const u = (k: number, j: number): number => unitHash(seed, 9000 + k, j);
  const neighbours: Neighbour[] = [];
  // Occupancy varies along the dial: a seeded sum of two slow waves, 0.28 to 0.73
  const w1 = 2 * Math.PI * u(0, 1);
  const w2 = 2 * Math.PI * u(0, 2);
  for (let k = 0; k < NEIGHBOUR_SLOTS; k++) {
    const f = NEIGHBOUR_FIRST_HZ + k * NEIGHBOUR_RASTER_HZ;
    const x = (f - NEIGHBOUR_FIRST_HZ) / 1e6;
    const pPresent = 0.5 + 0.225 * (0.6 * Math.sin((2 * Math.PI * x) / 6.5 + w1) + 0.4 * Math.sin((2 * Math.PI * x) / 2.3 + w2));
    if (u(k + 1, 1) >= pPresent || occupiedHz.some((o) => Math.abs(o - f) < NEIGHBOUR_CLEAR_HZ)) {
      continue;
    }
    const j = (n: number): number => u(k + 1, 10 + n);
    // A sixth of occupied slots hold a faint distant station 1 dB under to 2 dB over the floor; about 3 percent stand out by 3 to
    // 10 dB (sim-tells-6: both real empty channels of blind trial 5 showed a diffuse centred patch 3.0 to 3.5 dB over the
    // floor at its peak, which is an excess of about 0.5 dB here; with `-4 + 16 u^10` only 15 percent of slots showed anything
    // and the rare strong one sat at the centre of the trial's empty 90.5 MHz)
    // Only slots at -1 dB or more are rendered (NEIGHBOUR_RENDER_MIN_DB in sim-scene.ts), so the faint share is held at 17 percent:
    // rendering every faint slot cost 2.3 times the render time of an empty channel
    const excessDb = j(15) < 0.03 ? 3 + 7 * j(16) : j(14) < 0.17 ? -1 + 3 * j(17) : -4 + 2.5 * j(17);
    // A faint distant station is the one that fades in and out (blind trial 4: the real empty views showed "faint intermittent
    // central activity", the simulated one a steady plateau): 3 to 8 dB swings every 8 to 38 s
    const weak = excessDb < 4;
    neighbours.push({
      id: `nb-${(f / 1e5).toFixed(0)}`,
      frequencyHz: f,
      excessDb,
      kind: j(1) < 0.55 ? 'music-hot' : 'music-soft',
      startA: j(2),
      startB: j(3),
      rateA: 1 + (j(4) - 0.5) * 0.06,
      rateB: 1 + (j(5) - 0.5) * 0.06,
      fadeMixPeriodS: 15 + 45 * j(6),
      fadeMixPhase: 2 * Math.PI * j(7),
      fadeDepthDb: weak ? 3 + 5 * j(13) : 0.5 + 1.5 * j(8),
      fadePeriodS: weak ? 8 + 30 * j(9) : 20 + 70 * j(9),
      fadePhaseRad: 2 * Math.PI * j(10),
      pilotInjection: 0.08 + 0.015 * j(11),
      key: Math.floor(j(12) * 2 ** 31),
    });
  }
  const carriers: NarrowCarrier[] = [];
  const total = CARRIER_CANDIDATES_FM + CARRIER_CANDIDATES_2M;
  for (let i = 0; i < total; i++) {
    const j = (n: number): number => u(500 + i, n);
    const inFm = i < CARRIER_CANDIDATES_FM;
    const f = Math.round(inFm ? 87_900_000 + 20_100_000 * j(1) : 144_000_000 + 4_000_000 * j(1));
    // Blind trial 4: five of six real 500 kHz views of the FM band held no steady narrow line, so FM-band carriers are rare
    if (j(2) >= (inFm ? CARRIER_PRESENCE_FM : CARRIER_PRESENCE_2M) || occupiedHz.some((o) => Math.abs(o - f) < CARRIER_CLEAR_HZ)) {
      continue;
    }
    // Blind trial 4 (second look): a line that never moves, never has a width and switches on within a quarter of a second
    // looks planted. These drift 40 to 300 Hz per second, are 30 to 300 Hz wide, fade in and out over 2 to 6 s (and are
    // seldom steady), and a third of them come with related lines 12.5 to 50 kHz away (a sibling carrier or sidebands).
    const gate = { ...gatePlan(seed, 500 + i, 0.2), edgeS: 2 + 4 * j(8) };
    const excessDb = 3 + 15 * j(3) ** 1.3;
    const main: NarrowCarrier = {
      id: `carrier-${f}`,
      frequencyHz: f,
      excessDb,
      ...gate,
      driftRateHzPerS: 40 + 260 * j(4),
      driftPeriodS: 20 + 70 * j(5),
      driftPhaseRad: 2 * Math.PI * j(6),
      linewidthHz: 30 + 270 * j(7),
    };
    carriers.push(main);
    if (j(9) < 0.33) {
      const spacing = 12_500 * (1 + Math.floor(3 * j(10)));
      const lines = 1 + Math.floor(2.99 * j(11));
      for (let k = 1; k <= lines; k++) {
        const sign = k % 2 === 1 ? 1 : -1;
        carriers.push({
          ...main,
          id: `${main.id}${sign > 0 ? '+' : '-'}${k}`,
          frequencyHz: f + sign * spacing * Math.ceil(k / 2),
          excessDb: excessDb - 4 - 5 * j(12) - 2 * k,
          linewidthHz: main.linewidthHz * (1 + j(13)),
          familyOf: main.id,
        });
      }
    }
  }
  // Receiver-internal spurs: none. The three lines at multiples of fs/32 were assumed, never measured on a V3; the real
  // internal lines that have a source (the DC spike, the 446.4 MHz line) are modelled in the front end. The list and its
  // rendering stay so a measured spur can be added here with its source.
  const spurs: Spur[] = [];

  return { neighbours, carriers, spurs };
}

function gatePlan(seed: number, k: number, steadyShare: number): Intermittent {
  const r = (n: number): number => unitHash(seed, 9000 + k, 50 + n);

  return { steady: r(0) < steadyShare, periodS: 8 + 32 * r(1), duty: 0.3 + 0.4 * r(2), phaseS: 100 * r(3) };
}

export interface ViewFeature {
  kind: 'neighbour' | 'carrier' | 'spur';
  id: string;
  /** Offset from the view centre, Hz. */
  offsetHz: number;
  /** Excess over the floor, dB (an intermittent feature counts at its on level). */
  excessDb: number;
}

/**
 * The features that can show in a view of `rateHz` of span centred on `centreHz` (only those whose carrier lies inside the band,
 * with 50 kHz allowed at the edges; the spur offsets scale with the capture `rateHz`), with the excess over the floor they would show when on. For tests and reports; the
 * renderer uses the same plan.
 */
export function featuresInView(plan: BackgroundPlan, centreHz: number, spanHz: number, rateHz = SPUR_REFERENCE_RATE_HZ): ViewFeature[] {
  const half = spanHz / 2 + 50_000;
  const out: ViewFeature[] = [];
  for (const n of plan.neighbours) {
    const d = n.frequencyHz - centreHz;
    if (Math.abs(d) <= half) {
      out.push({ kind: 'neighbour', id: n.id, offsetHz: d, excessDb: n.excessDb });
    }
  }
  for (const c of plan.carriers) {
    const d = c.frequencyHz - centreHz;
    if (Math.abs(d) <= half) {
      out.push({ kind: 'carrier', id: c.id, offsetHz: d, excessDb: c.excessDb });
    }
  }
  for (const s of plan.spurs) {
    const d = (s.offsetHz * rateHz) / SPUR_REFERENCE_RATE_HZ;
    if (Math.abs(d) <= half) {
      out.push({ kind: 'spur', id: s.id, offsetHz: d, excessDb: s.excessDb });
    }
  }

  return out;
}
