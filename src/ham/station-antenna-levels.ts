/**
 * @file station-antenna-levels - the bench's antenna and feed as numbers for the SDR engine
 * @description Reads the live bench (the receiver's resolved RF path and the antenna on it) and returns, for each
 * simulated station, the antenna term in dB (rf/station-antenna-term.ts). Called when
 * the bench changes; the engine ramps and applies the numbers.
 */
import type { HamStationManager } from './ham-station-manager';
import { type StationGeometry, stationAntennaTermDb } from './rf/station-antenna-term';

export interface AntennaLevels {
  stationTermsDb: Record<string, number>;
}

/** Path and antenna of a receiver at one frequency. */
function receiverPath(m: HamStationManager, receiverId: string, fMHz: number) {
  const path = m.rfPath(receiverId, fMHz);
  const dev = path.antennaDeviceId ? m.device(path.antennaDeviceId) : undefined;
  const ant = dev && !dev.removed && !dev.spare ? dev.antenna : undefined;

  return { path, ant };
}

/** The antenna levels now. */
export function antennaLevels(manager: HamStationManager, receiverId: string, stations: readonly StationGeometry[]): AntennaLevels {
  const stationTermsDb: Record<string, number> = {};
  for (const g of stations) {
    const { path, ant } = receiverPath(manager, receiverId, g.frequencyHz / 1e6);
    stationTermsDb[g.id] = manager.channelOnAir(g.frequencyHz) ? stationAntennaTermDb(g, path, ant) : -120;
  }

  return { stationTermsDb };
}
