/**
 * @file station-antenna-levels - the bench's antenna and feed as numbers for the SDR engine
 * @description Reads the live bench (the receiver's resolved RF path and the antenna on it) and returns, for each
 * simulated station, the antenna term in dB (rf/station-antenna-term.ts), plus the opt-in change of a real radio's
 * samples relative to the default bench. Called when the bench changes; the engine ramps and applies the numbers.
 */
import type { HamStationManager } from './ham-station-manager';
import { nonDirectionalTermDb, realSampleTermDb, type StationGeometry, stationAntennaTermDb } from './rf/station-antenna-term';

export interface AntennaLevels {
  stationTermsDb: Record<string, number>;
  /** Non-directional change of a real radio's samples against the default bench at the tuned frequency, dB, never above 0 */
  realSamplesDb: number;
}

/** Path and antenna of a receiver at one frequency. */
function receiverPath(m: HamStationManager, receiverId: string, fMHz: number) {
  const path = m.rfPath(receiverId, fMHz);
  const dev = path.antennaDeviceId ? m.device(path.antennaDeviceId) : undefined;
  const ant = dev && !dev.removed && !dev.spare ? dev.antenna : undefined;

  return { path, ant };
}

/**
 * The antenna levels now. `reference` is a manager built from the default bench (the scenario's own station config): the
 * real-sample term is measured against it. Without one the real-sample term is 0 dB.
 */
export function antennaLevels(
  manager: HamStationManager,
  receiverId: string,
  stations: readonly StationGeometry[],
  tunedHz: number,
  reference: HamStationManager | null
): AntennaLevels {
  const stationTermsDb: Record<string, number> = {};
  for (const g of stations) {
    const { path, ant } = receiverPath(manager, receiverId, g.frequencyHz / 1e6);
    stationTermsDb[g.id] = stationAntennaTermDb(g, path, ant);
  }
  let realSamplesDb = 0;
  if (reference) {
    const fMHz = tunedHz / 1e6;
    const now = receiverPath(manager, receiverId, fMHz);
    const ref = receiverPath(reference, receiverId, fMHz);
    realSamplesDb = realSampleTermDb(nonDirectionalTermDb(now.path, now.ant), nonDirectionalTermDb(ref.path, ref.ant));
  }

  return { stationTermsDb, realSamplesDb };
}
