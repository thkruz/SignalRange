// Annual rain attenuation statistics for link budgets, delegated to rftk (lib/rftk): ITU-R P.618-14 section 2.2.1.1,
// validated there against the ITU-R SG3 workbook. Rain at this instant is the site path environment (site-environment.ts).
// Frequencies in GHz, angles in degrees.
import { rainAttenuationP618 } from '@rftk';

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
    elevationDeg: path.elevationDeg,
    tiltDeg: path.tiltDeg,
    latitudeDeg: path.latitudeDeg,
    stationHeightKm: path.stationHeightKm,
    rainHeightKm: path.rainHeightKm,
    rainRate001MmPerH: path.rainRate001MmH,
    percent: path.percent,
  }).attenuationDb;
}
