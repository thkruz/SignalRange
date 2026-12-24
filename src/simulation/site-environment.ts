// The paths into one station: free space, gas, rain and scintillation, from klgs. SignalRange brings the gas table, the
// authored rain cell, the rain height and the random streams. The antennas of a station share one environment.
import { gasAttenuationDb } from '@app/simulation/gas-loss';
import { liveRainLossDb, RAIN_MIN_ELEVATION_DEG } from '@app/simulation/rain-loss';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { getSimulatedNowMs } from '@app/simulation/sim-time';
import type { AntennaNoiseInput, Direction } from '@klgs/equipment';
import { authoredRainCellFactor, PathEnvironment, type PathFadingSaved, type PathLoss, type PathSource, rainXpdDb } from '@klgs/rf-environment';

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

/** The klgs paths with the rain fade held below 5 degrees elevation, for the signal, the uplink and the sky noise alike */
class SiteEnvironment extends PathEnvironment {
  private rainDb_(frequencyHz: number, elevationDeg: number, tiltDeg?: number): number {
    return liveRainLossDb(this.config, frequencyHz, elevationDeg, this.snapshot().rainRateMmH, tiltDeg);
  }

  override pathLoss(path: Omit<PathSource, 'carriers'>, frequencyHz: number, tiltDeg?: number): PathLoss {
    const loss = super.pathLoss(path, frequencyHz, tiltDeg);
    if (path.kind !== 'space' || path.direction.elDeg >= RAIN_MIN_ELEVATION_DEG) return loss;
    const rainDb = this.rainDb_(frequencyHz, Math.max(this.config.minElevationDeg, path.direction.elDeg), tiltDeg);

    return { ...loss, rainDb, totalDb: loss.freeSpaceDb + loss.gasDb + rainDb + loss.extraDb };
  }

  override rainXpdDb(frequencyHz: number, elevationDeg: number, tiltDeg: number): number | undefined {
    if (elevationDeg >= RAIN_MIN_ELEVATION_DEG) return super.rainXpdDb(frequencyHz, elevationDeg, tiltDeg);
    const elDeg = Math.max(this.config.minElevationDeg, elevationDeg);

    return rainXpdDb({ frequencyHz, elevationDeg: elDeg, tiltDeg, rainAttenuationDb: (hz) => this.rainDb_(hz, elDeg, tiltDeg) });
  }

  override noiseInput(boresight: Direction, frequencyHz: number, tiltDeg?: number): AntennaNoiseInput {
    const input = super.noiseInput(boresight, frequencyHz, tiltDeg);
    if (input.elevationDeg >= RAIN_MIN_ELEVATION_DEG) return input;

    return {
      ...input,
      rainAttenuationDb: this.rainDb_(frequencyHz, Math.max(this.config.minElevationDeg, input.elevationDeg), tiltDeg),
      carrierRainAttenuationDb: this.rainDb_(frequencyHz, input.elevationDeg, tiltDeg),
    };
  }
}

/**
 * The path environment of one station. Its rain rate is set by the antennas, which hold it in their saved state. The
 * station saves the fades (`saveFades`), so a resumed mission reads the same signal levels.
 */
export function createSiteEnvironment({ elevationM = 0, surfaceWaterVapourGm3, stationId }: SiteConditions = {}): PathEnvironment {
  return new SiteEnvironment(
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
