/**
 * @file Solar noise - what the Sun behind a satellite adds to an antenna's noise
 * @description The measured solar flux at the receive frequency, the antenna's own pattern over the Sun's disc, and the
 * path of the disc across the beam. The conversion to antenna temperature is rftk's `sourceAntennaTemperatureK`.
 */

import { sourceAntennaTemperatureK } from '@rftk';

/** 1 solar flux unit = 1e-22 W m^-2 Hz^-1 = 10^4 Jy */
const JY_PER_SFU = 1e4;

/**
 * Solar flux on 2026-03-02, near local noon (17:00 UTC), Sagamore Hill Radio Observatory (Massachusetts), sfu.
 *
 * Source: US Air Force Radio Solar Telescope Network, archived by NOAA NCEI (US Government data, public domain):
 * www.ngdc.noaa.gov/stp/space-weather/solar-data/solar-features/solar-radio/noontime-flux/sagamore-hill/
 * sgmr_noontime-flux_2026.txt, line "260302 SGMR 58 54 63 99 163 191 321 556". The columns are the eight RSTN
 * frequencies; the units and the correction to 1 AU are given in ftp.swpc.noaa.gov/pub/lists/radio/README and rad.txt.
 * The Earth was 0.9 % nearer than 1 AU that day, so the flux at the dish was 0.08 dB higher; that is left out.
 */
export const SOLAR_FLUX_SFU: ReadonlyArray<{ frequencyHz: number; sfu: number }> = [
  { frequencyHz: 245e6, sfu: 58 },
  { frequencyHz: 410e6, sfu: 54 },
  { frequencyHz: 610e6, sfu: 63 },
  { frequencyHz: 1415e6, sfu: 99 },
  { frequencyHz: 2695e6, sfu: 163 },
  { frequencyHz: 4995e6, sfu: 191 },
  { frequencyHz: 8800e6, sfu: 321 },
  { frequencyHz: 15_400e6, sfu: 556 },
];

/** Radius of the Sun's disc, degrees: 959.63 arcseconds at 1 AU (IAU 1976 value, Astronomical Almanac section K) */
export const SUN_RADIUS_DEG = 959.63 / 3600;

/** How fast the Sun crosses the sky near an equinox, degrees per second: one turn in a mean solar day, on the equator */
export const SUN_RATE_DEG_PER_S = 360 / 86_400;

/**
 * Solar flux at a frequency, Jy: the measurement, straight between its frequencies on log scales. Undefined outside
 * 245 MHz to 15.4 GHz, where there is no measurement here to use.
 */
export function solarFluxJy(frequencyHz: number): number | undefined {
  const above = SOLAR_FLUX_SFU.findIndex((row) => row.frequencyHz >= frequencyHz);
  if (above < 0) return undefined;
  const high = SOLAR_FLUX_SFU[above];
  if (high.frequencyHz === frequencyHz) return high.sfu * JY_PER_SFU;
  if (above === 0) return undefined;
  const low = SOLAR_FLUX_SFU[above - 1];
  const part = Math.log(frequencyHz / low.frequencyHz) / Math.log(high.frequencyHz / low.frequencyHz);

  return low.sfu * (high.sfu / low.sfu) ** part * JY_PER_SFU;
}

/** Angle between the beam and the middle of the Sun, degrees, `secondsFromPeak` before or after the closest approach */
export function sunSeparationDeg(secondsFromPeak: number, closestApproachDeg: number): number {
  return Math.hypot(closestApproachDeg, SUN_RATE_DEG_PER_S * secondsFromPeak);
}

const DISC_RINGS = 6;
const DISC_SPOKES = 12;

/**
 * Antenna temperature the Sun adds at the aperture, K, with its middle `separationDeg` from the beam. The disc is about as
 * wide as the beam of a large dish, and rftk's function is for a source that is small against the beam, so the disc is
 * cut into pieces of equal area and each piece is seen with the gain in its own direction.
 *
 * Pieces beyond `beamEdgeDeg` add nothing. The dish pattern out there is the ITU-R envelope, a limit on sidelobe peaks and
 * not the gain, so it cannot say how much of the Sun comes in.
 */
export function solarAntennaTemperatureK(frequencyHz: number, separationDeg: number, gainDbi: (offAxisDeg: number) => number, beamEdgeDeg: number): number {
  const fluxDensityJy = solarFluxJy(frequencyHz);
  if (fluxDensityJy === undefined) return 0;
  const pieces = DISC_RINGS * DISC_SPOKES;
  let sum = 0;
  for (let ring = 0; ring < DISC_RINGS; ring++) {
    const radius = SUN_RADIUS_DEG * Math.sqrt((ring + 0.5) / DISC_RINGS);
    for (let spoke = 0; spoke < DISC_SPOKES; spoke++) {
      const angle = (2 * Math.PI * (spoke + 0.5)) / DISC_SPOKES;
      const offAxisDeg = Math.hypot(separationDeg + radius * Math.cos(angle), radius * Math.sin(angle));
      if (offAxisDeg > beamEdgeDeg) continue;
      sum += sourceAntennaTemperatureK({ fluxDensityJy: fluxDensityJy / pieces, antennaGainDbi: gainDbi(offAxisDeg), frequencyHz });
    }
  }

  return sum;
}
