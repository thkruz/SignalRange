/**
 * @file station-antenna-term - what the bench's antenna and feed do to one simulated station, dB
 * @description The simulated radio's stations are stored as the power an isotropic, matched, lossless antenna would
 * deliver at the receiver site (`VirtualTransmitter.levelDbm`). This module turns the live bench into the dB to add
 * to that level, per station, from the existing ham RF functions (no second antenna model):
 *
 *   term = antenna gain toward the station at its frequency (antennaGainDbi)
 *        - polarisation loss (polarizationLossDb)
 *        - feed-line, adapter, discontinuity and loose-connection loss and the antenna's own mismatch
 *          (the path transducer factor, as station-rx uses on the receive side)
 *
 * Pure and deterministic: path and antenna state in, number out. No sample-rate work happens here; the engine gets a
 * small table of these numbers by message when the bench changes.
 */
import type { StationBearing, StationPolarization } from '@app/sdr/engine/sim/sim-scene';
import { powerRatioToDbSafe } from '../radio/db-convert';
import { type AntennaState, antennaGainDbi, antennaPolarization, type Polarization, polarizationLossDb } from './antenna-model';
import { pathTransducerFactor, type RfPath } from './rf-path';

/**
 * Level of a station with no antenna on the radio's input, relative to its isotropic level, dB. ASSUMPTION, not a
 * measurement: an RTL-SDR with an open or terminated SMA input still hears strong local stations a little through its
 * board, the USB cable and the laptop, and 60 dB down is a defensible stand-in for that (a screened 50 ohm
 * termination on a bare dongle typically shows broadcast stations 50 to 70 dB below an antenna). It is a fixed number
 * so a disconnected antenna drops stations to just above or into the receiver's own floor, never to minus infinity.
 */
export const NO_ANTENNA_LEAKAGE_DB = -60;

export interface StationGeometry {
  id: string;
  frequencyHz: number;
  bearing?: StationBearing;
  polarization?: StationPolarization;
}

/** Transmit polarisation of a simulated station as the ham polarisation type; broadcast 'circular' costs a linear antenna 3 dB. */
export function stationPolarization(p: StationPolarization | undefined): Polarization {
  if (p === 'circular') return { kind: 'rhcp' };

  return { kind: 'linear', angleDeg: p === 'horizontal' ? 90 : 0 };
}

/** True when the path ends in a connected, seated antenna that this module can use. */
export function pathHasAntenna(path: Pick<RfPath, 'valid' | 'termination'>, ant: AntennaState | undefined): ant is AntennaState {
  return path.valid && path.termination === 'antenna' && ant !== undefined;
}

/** Feed-line, adapter, connection and mismatch loss of a resolved path, dB (positive = loss). */
export function pathLossDb(path: Pick<RfPath, 'elements' | 'loadGamma' | 'totalLossDb'>): number {
  return -powerRatioToDbSafe(Math.max(pathTransducerFactor(path), 1e-30));
}

/** The antenna term of one station, dB. `path` is the receiver's path resolved at the station's frequency. */
export function stationAntennaTermDb(g: StationGeometry, path: RfPath, ant: AntennaState | undefined): number {
  if (!pathHasAntenna(path, ant)) return NO_ANTENNA_LEAKAGE_DB;
  const fMHz = g.frequencyHz / 1e6;
  const gain = antennaGainDbi(ant, fMHz, g.bearing?.azDeg ?? 0, g.bearing?.elDeg ?? 0);
  const pol = polarizationLossDb(stationPolarization(g.polarization), antennaPolarization(ant));
  const term = gain - pol - pathLossDb(path);

  return Number.isFinite(term) ? term : NO_ANTENNA_LEAKAGE_DB;
}

/**
 * The part of the term that does not depend on where a station is: feed line, adapters, connections and mismatch at
 * `frequencyHz`, dB (<= 0). With no antenna connected: the leakage figure.
 */
export function nonDirectionalTermDb(path: RfPath, ant: AntennaState | undefined): number {
  return pathHasAntenna(path, ant) ? -pathLossDb(path) : NO_ANTENNA_LEAKAGE_DB;
}

/**
 * Change of the real radio's samples relative to the default bench, dB, attenuation only (never above 0). A real
 * band cannot be re-aimed per station, so only the non-directional part applies.
 */
export function realSampleTermDb(current: number, reference: number): number {
  return Math.min(0, current - reference);
}
