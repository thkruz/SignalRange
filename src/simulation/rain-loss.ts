// ITU-R P.838-3 equations 1–5 and Tables 1–4. Frequencies in GHz, angles in degrees.
const RAD = Math.PI / 180;

function curve(logF: number, slope: number, intercept: number, terms: readonly (readonly number[])[]): number {
  let value = slope * logF + intercept;
  for (const [amplitude, centre, width] of terms) {
    value += amplitude * Math.exp(-(((logF - centre) / width) ** 2));
  }
  return value;
}

const KH = [
  [-5.3398, -0.10008, 1.13098],
  [-0.35351, 1.2697, 0.454],
  [-0.23789, 0.86036, 0.15354],
  [-0.94158, 0.64552, 0.16817],
];
const KV = [
  [-3.80595, 0.56934, 0.81061],
  [-3.44965, -0.22911, 0.51059],
  [-0.39902, 0.73042, 0.11899],
  [0.50167, 1.07319, 0.27195],
];
const AH = [
  [-0.14318, 1.82442, -0.55187],
  [0.29591, 0.77564, 0.19822],
  [0.32177, 0.63773, 0.13164],
  [-5.3761, -0.9623, 1.47828],
  [16.1721, -3.2998, 3.4399],
];
const AV = [
  [-0.07771, 2.3384, -0.76284],
  [0.56727, 0.95545, 0.54039],
  [-0.20238, 1.1452, 0.26809],
  [-48.2991, 0.791669, 0.116226],
  [48.5833, 0.791459, 0.116479],
];

/** Specific rain loss in dB/km. Use a tilt of 45 degrees for circular polarisation. */
export function specificRainDbPerKm(fGHz: number, rateMmH: number, elevationDeg: number, tiltDeg: number): number {
  if (rateMmH === 0) {
    return 0;
  }
  const x = Math.log10(fGHz);
  const kh = 10 ** curve(x, -0.18961, 0.71147, KH);
  const kv = 10 ** curve(x, -0.16398, 0.63297, KV);
  const ah = curve(x, 0.67849, -1.95537, AH);
  const av = curve(x, -0.053739, 0.83433, AV);
  const projection = Math.cos(elevationDeg * RAD) ** 2 * Math.cos(2 * tiltDeg * RAD);
  const h = kh * (1 + projection);
  const v = kv * (1 - projection);
  return ((h + v) / 2) * rateMmH ** ((h * ah + v * av) / (h + v));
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

/** P.618-14 §2.2.1.1, predicted annual rain attenuation exceeded (dB). */
export function annualRainLossDb(path: RainClimatePath): number {
  const { frequencyGHz: f, elevationDeg, latitudeDeg, tiltDeg, percent: p } = path;
  if (
    ![f, p, elevationDeg, tiltDeg, latitudeDeg, path.stationHeightKm, path.rainHeightKm, path.rainRate001MmH].every(Number.isFinite) ||
    !(p >= 0.001 && p <= 5 && f >= 1 && f <= 55 && elevationDeg > 0 && elevationDeg <= 90 && Math.abs(latitudeDeg) <= 90 && path.rainRate001MmH >= 0)
  ) {
    throw new RangeError('Invalid P.618-14 rain prediction inputs');
  }
  const thickness = path.rainHeightKm - path.stationHeightKm;
  if (thickness <= 0 || path.rainRate001MmH === 0) {
    return 0;
  }
  const angle = elevationDeg * RAD;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const slant = elevationDeg >= 5 ? thickness / sin : (2 * thickness) / (Math.sqrt(sin ** 2 + (2 * thickness) / 8500) + sin);
  const ground = slant * cos;
  const gamma = specificRainDbPerKm(f, path.rainRate001MmH, elevationDeg, tiltDeg);
  const reduction = 1 / (1 + 0.78 * Math.sqrt((ground * gamma) / f) - 0.38 * (1 - Math.exp(-2 * ground)));
  const length = Math.atan2(thickness, ground * reduction) > angle ? slant * reduction : thickness / sin;
  const absLat = Math.abs(latitudeDeg);
  const chi = Math.max(0, 36 - absLat);
  const vertical = 1 / (1 + Math.sqrt(sin) * ((31 * (1 - Math.exp(-elevationDeg / (1 + chi))) * Math.sqrt(length * gamma)) / f ** 2 - 0.45));
  const a001 = gamma * length * vertical;
  let beta = 0;
  if (p < 1 && absLat < 36) {
    beta = -0.005 * (absLat - 36);
    if (elevationDeg < 25) {
      beta += 1.8 - 4.25 * sin;
    }
  }
  return a001 * (p / 0.01) ** -(0.655 + 0.033 * Math.log(p) - 0.045 * Math.log(a001) - beta * (1 - p) * sin);
}
