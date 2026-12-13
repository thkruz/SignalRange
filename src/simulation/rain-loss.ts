// Rain attenuation, delegated to rftk (lib/rftk): ITU-R P.838-3 specific attenuation and
// P.618-14 section 2.2.1.1 annual statistics, validated there against the ITU-R SG3 workbook.
// This file keeps SignalRange's call signatures. Frequencies in GHz, angles in degrees.
import { rainAttenuationP618, specificRainAttenuationP838 } from '@rftk';

/**
 * Specific rain loss in dB/km. tiltDeg is the polarization tilt from horizontal (P.838-3 tau):
 * 0 for horizontal, 90 for vertical, 45 for circular. See `rainTiltDeg`.
 */
export function specificRainDbPerKm(fGHz: number, rateMmH: number, elevationDeg: number, tiltDeg: number): number {
  return specificRainAttenuationP838({ frequencyGHz: fGHz, rainRateMmPerH: rateMmH, elevationDeg, tiltDeg });
}

/**
 * P.838-3 polarization tilt for a carrier: linear polarization tilted by its skew (rotation, degrees from the
 * station's horizontal), circular at 45 degrees.
 */
export function rainTiltDeg(polarization: 'H' | 'V' | 'RHCP' | 'LHCP' | null | undefined, skewDeg: number): number {
  switch (polarization) {
    case 'H':
      return skewDeg;
    case 'V':
      return 90 + skewDeg;
    case 'RHCP':
    case 'LHCP':
      return 45;
    default:
      throw new RangeError(`rain tilt needs a polarization, got ${String(polarization)}`);
  }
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
    elevationDeg: path.elevationDeg,
    tiltDeg: path.tiltDeg,
    latitudeDeg: path.latitudeDeg,
    stationHeightKm: path.stationHeightKm,
    rainHeightKm: path.rainHeightKm,
    rainRate001MmPerH: path.rainRate001MmH,
    percent: path.percent,
  }).attenuationDb;
}
