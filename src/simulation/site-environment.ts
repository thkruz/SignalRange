// The paths into one station: free space, gas, rain and scintillation, from klgs. SignalRange brings the gas table, the
// authored rain cell, the rain height and the random streams. The antennas of a station share one environment.
import { gasAttenuationDb } from '@app/simulation/gas-loss';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { getSimulatedNowMs } from '@app/simulation/sim-time';
import { authoredRainCellFactor, PathEnvironment, type PathFadingSaved } from '@klgs/rf-environment';

/** Mean rain height above the station for the mid/high-latitude sites in play, km */
const RAIN_HEIGHT_KM = 2.5;
/** Gas and rain are evaluated no lower than this, degrees */
const MIN_ELEVATION_DEG = 1;

export interface SiteConditions {
  /** Station height above mean sea level, m */
  elevationM?: number;
  /** Surface water vapour, g/m^3; the gas table's global mean when absent */
  surfaceWaterVapourGm3?: number;
  /** Turns scintillation on and names the station's random stream. Without it the paths do not fade. */
  stationId?: string;
}

/**
 * The path environment of one station. Its rain rate is set by the antennas, which hold it in their saved state. The
 * station saves the fades (`saveFades`), so a resumed mission reads the same signal levels.
 */
export function createSiteEnvironment({ elevationM = 0, surfaceWaterVapourGm3, stationId }: SiteConditions = {}): PathEnvironment {
  return new PathEnvironment(
    {
      clock: { runMs: () => SimClock.runMs(), nowMs: () => getSimulatedNowMs() },
      // Looked up at each draw: a new session replaces the streams
      random: (name) => Rng.stream(name),
    },
    {
      gasLossDb: (frequencyHz, elevationDeg) => gasAttenuationDb(frequencyHz, elevationDeg, elevationM / 1000, surfaceWaterVapourGm3),
      rainPathFactor: authoredRainCellFactor,
      rainHeightKm: RAIN_HEIGHT_KM,
      minElevationDeg: MIN_ELEVATION_DEG,
      // The dishes of a station differ, so each names its own in every call
      ...(stationId === undefined ? {} : { fading: { stationId } }),
    }
  );
}

/** Run time starts again at a restore, so in a save the times of the fades count from the save. */
const shiftFades = (fades: PathFadingSaved, byMs: number): PathFadingSaved =>
  Object.fromEntries(Object.entries(fades).map(([id, path]) => [id, { ...path, atMs: path.atMs + byMs }]));

export function saveFades(environment: PathEnvironment): PathFadingSaved {
  return shiftFades(environment.snapshot().fading ?? {}, -SimClock.runMs());
}

export function restoreFades(environment: PathEnvironment, saved: PathFadingSaved): void {
  environment.restore({ ...environment.snapshot(), fading: shiftFades(saved, SimClock.runMs()) });
}
