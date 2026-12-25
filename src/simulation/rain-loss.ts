// Annual rain attenuation statistics for link budgets, delegated to rftk (lib/rftk): ITU-R P.618-14 section 2.2.1.1,
// validated there against the ITU-R SG3 workbook. Rain at this instant is the authored cell of the site path environment
// (site-environment.ts), delegated to klgs. Angles in degrees.
import { type PathModel, rainLossDb } from '@klgs/rf-environment';
import { rainAttenuationP618 } from '@rftk';

/** Below this elevation both rain fades keep their value at this elevation, as klgs does for scintillation (path-fading.ts). */
export const RAIN_MIN_ELEVATION_DEG = 5;

const rainElevationDeg = (elevationDeg: number): number => (elevationDeg > 0 ? Math.max(RAIN_MIN_ELEVATION_DEG, elevationDeg) : elevationDeg);

/** Rain fade at this instant, dB. 0 at or below the horizon and below 1 GHz; throws above 55 GHz and above 90 degrees. */
export function liveRainLossDb(model: PathModel, frequencyHz: number, elevationDeg: number, rainRateMmH: number, tiltDeg?: number): number {
  return rainLossDb(model, frequencyHz, rainElevationDeg(elevationDeg), rainRateMmH, tiltDeg);
}

export interface RainClimatePath {
  frequencyGHz: number;
  elevationDeg: number;
  tiltDeg: number;
  latitudeDeg: number;
  stationHeightKm: number;
  /** P.839 rain height above mean sea level. */
  rainHeightKm: number;
  /** One-minute rain rate exceeded for 0.01% of an average year. */
  rainRate001MmH: number;
  /** Percentage of an average year, 0.001 through 5. */
  percent: number;
}

/** P.618-14 §2.2.1.1, predicted annual rain attenuation exceeded (dB). Throws RangeError outside its domain. */
export function annualRainLossDb(path: RainClimatePath): number {
  return rainAttenuationP618({
    frequencyGHz: path.frequencyGHz,
    elevationDeg: rainElevationDeg(path.elevationDeg),
    tiltDeg: path.tiltDeg,
    latitudeDeg: path.latitudeDeg,
    stationHeightKm: path.stationHeightKm,
    rainHeightKm: path.rainHeightKm,
    rainRate001MmPerH: path.rainRate001MmH,
    percent: path.percent,
  }).attenuationDb;
}
