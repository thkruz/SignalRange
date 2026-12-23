const DEG = Math.PI / 180;
const J2000_MS = Date.UTC(2000, 0, 1, 12);

/** Where something stands in the sky, degrees: azimuth clockwise from north, elevation above the horizon */
export interface SkyPoint {
  azimuth: number;
  elevation: number;
}

export interface SkyBodies {
  sun: SkyPoint;
  moon: SkyPoint;
  /** Lit part of the moon's face, 0 new to 1 full */
  moonLit: number;
  /** Local sidereal time, degrees: how far the stars have turned */
  sidereal: number;
}

const sin = (deg: number): number => Math.sin(deg * DEG);
const cos = (deg: number): number => Math.cos(deg * DEG);

/** Right ascension and declination, degrees, from ecliptic longitude and latitude */
function toEquator(lon: number, lat: number, tilt: number): { ra: number; dec: number } {
  const x = cos(lat) * cos(lon);
  const y = cos(tilt) * cos(lat) * sin(lon) - sin(tilt) * sin(lat);
  const z = sin(tilt) * cos(lat) * sin(lon) + cos(tilt) * sin(lat);

  return { ra: Math.atan2(y, x) / DEG, dec: Math.asin(z) / DEG };
}

function toHorizon({ ra, dec }: { ra: number; dec: number }, latitude: number, sidereal: number): SkyPoint {
  const hour = sidereal - ra;
  const north = cos(latitude) * sin(dec) - sin(latitude) * cos(dec) * cos(hour);
  const east = -cos(dec) * sin(hour);
  const up = sin(latitude) * sin(dec) + cos(latitude) * cos(dec) * cos(hour);

  return { azimuth: (Math.atan2(east, north) / DEG + 360) % 360, elevation: Math.asin(Math.max(-1, Math.min(1, up))) / DEG };
}

/**
 * Sun, moon and stars over a place. The short series of the Astronomical Almanac: the sun is good to 0.01 degrees and the
 * moon to about 0.3, half its own width, which is plenty for a picture.
 */
export function skyBodies(latitude: number, longitude: number, date: Date): SkyBodies {
  const days = (date.getTime() - J2000_MS) / 86_400_000;
  const t = days / 36525;
  const tilt = 23.439 - 0.0000004 * days;
  const sidereal = (((280.46062 + 360.98564737 * days + longitude) % 360) + 360) % 360;

  const g = 357.528 + 0.9856003 * days;
  const sunLon = 280.46 + 0.9856474 * days + 1.915 * sin(g) + 0.02 * sin(2 * g);

  const moonLon =
    218.32 +
    481267.881 * t +
    6.29 * sin(135 + 477198.87 * t) -
    1.27 * sin(259.3 - 413335.36 * t) +
    0.66 * sin(235.7 + 890534.22 * t) +
    0.21 * sin(269.9 + 954397.74 * t) -
    0.19 * sin(357.5 + 35999.05 * t) -
    0.11 * sin(186.5 + 966404.03 * t);
  const moonLat = 5.13 * sin(93.3 + 483202.02 * t) + 0.28 * sin(228.2 + 960400.89 * t) - 0.28 * sin(318.3 + 6003.15 * t) - 0.17 * sin(217.6 - 407332.21 * t);

  const moon = toHorizon(toEquator(moonLon, moonLat, tilt), latitude, sidereal);
  // The moon is near enough that standing on the surface, not at the center of the Earth, lowers it by up to a degree
  moon.elevation -= 0.95 * cos(moon.elevation);

  return {
    sun: toHorizon(toEquator(sunLon, 0, tilt), latitude, sidereal),
    moon,
    moonLit: (1 - cos(moonLat) * cos(moonLon - sunLon)) / 2,
    sidereal,
  };
}
