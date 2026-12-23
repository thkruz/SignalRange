// The paths into one station: free space, gas and rain, from klgs. SignalRange brings the gas table, the authored rain
// cell and the rain height. The antennas of a station share one environment.
import { gasAttenuationDb } from '@app/simulation/gas-loss';
import { SimClock } from '@app/simulation/sim-clock';
import { getSimulatedNowMs } from '@app/simulation/sim-time';
import { authoredRainCellFactor, PathEnvironment } from '@klgs/rf-environment';

/** Mean rain height above the station for the mid/high-latitude sites in play, km */
const RAIN_HEIGHT_KM = 2.5;
/** Gas and rain are evaluated no lower than this, degrees */
const MIN_ELEVATION_DEG = 1;

export interface SiteConditions {
  /** Station height above mean sea level, m */
  elevationM?: number;
  /** Surface water vapour, g/m^3; the gas table's global mean when absent */
  surfaceWaterVapourGm3?: number;
}

/** The path environment of one station. Its rain rate is set by the antennas, which hold it in their saved state. */
export function createSiteEnvironment({ elevationM = 0, surfaceWaterVapourGm3 }: SiteConditions = {}): PathEnvironment {
  return new PathEnvironment(
    {
      clock: { runMs: () => SimClock.runMs(), nowMs: () => getSimulatedNowMs() },
      random: () => {
        throw new Error('the path environment draws no random numbers');
      },
    },
    {
      gasLossDb: (frequencyHz, elevationDeg) => gasAttenuationDb(frequencyHz, elevationDeg, elevationM / 1000, surfaceWaterVapourGm3),
      rainPathFactor: authoredRainCellFactor,
      rainHeightKm: RAIN_HEIGHT_KM,
      minElevationDeg: MIN_ELEVATION_DEG,
    }
  );
}
