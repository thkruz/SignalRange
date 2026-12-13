// Clear-sky gaseous attenuation, delegated to rftk (lib/rftk): ITU-R P.676-13 Annex 1 line-by-line slant path
// through the P.835-6 reference atmosphere. Frequencies in Hz at the call boundary, angles in degrees.
//
// Annex 1 costs about 3 ms per call, too slow for a per-frame link budget. So for each (frequency, station height)
// the exact Annex 1 value is computed once on a fixed elevation grid and the frame-rate value is interpolated from
// that table. The interpolation is an approximation of Annex 1, not part of the Recommendation; its measured error
// against direct Annex 1 calls is bounded by `test/simulation/gas-loss.test.ts` (see GAS_TABLE_TOLERANCE).
import { prepareSlantPathP676Annex1, slantPathGasAttenuationP676Annex1 } from '@rftk';

/** P.835-6 section 1.1 global mean surface water-vapour density, g/m^3. */
export const GAS_SURFACE_WATER_VAPOUR_GM3 = 7.5;
/** P.676-13 lower frequency limit, Hz. Below it gas absorption is not modelled (see `gasAttenuationDb`). */
export const GAS_MIN_FREQUENCY_HZ = 1e9;
/** P.676-13 Annex 1 upper frequency limit, Hz. */
export const GAS_MAX_FREQUENCY_HZ = 1000e9;

/**
 * Elevation grid, degrees: 0.125 deg steps to 1 deg and 0.5 deg to 10 deg (refraction and path length change fastest
 * there), 1 deg to 20, 2.5 deg to 90. Measured maximum interpolation error 1e-4 relative or better.
 */
const ELEVATION_GRID_DEG: readonly number[] = (() => {
  const grid: number[] = [];
  for (let el = 0; el < 1; el += 0.125) grid.push(el);
  for (let el = 1; el < 10; el += 0.5) grid.push(el);
  for (let el = 10; el < 20; el += 1) grid.push(el);
  for (let el = 20; el <= 90; el += 2.5) grid.push(el);
  return grid;
})();

interface GasTable {
  /** ln(attenuation in dB) at each grid elevation. */
  lnA: Float64Array;
  /** Natural cubic spline second derivatives of lnA over ELEVATION_GRID_DEG. */
  y2: Float64Array;
}

const tables = new Map<string, GasTable>();
/** Cache limit: Doppler-shifted carriers produce many distinct frequencies. Oldest entries go first. */
const MAX_TABLES = 256;
/**
 * Carrier frequencies are keyed at this resolution (Hz). Gas attenuation varies on a scale of GHz (line widths are
 * hundreds of MHz at the surface), so a 100 kHz step changes the value by under 1e-4 relative; this keeps Doppler
 * from building a table per frame. Tested in gas-loss.test.ts.
 */
export const GAS_FREQUENCY_STEP_HZ = 1e5;

function buildTable(frequencyHz: number, stationHeightKm: number, rhoGm3: number): GasTable {
  const n = ELEVATION_GRID_DEG.length;
  const lnA = new Float64Array(n);
  // The layer stack (geometry, refractivity, specific attenuation) does not depend on elevation: prepare it once and
  // integrate each grid ray (bit-identical to one-shot Annex 1 calls; about 5 ms per table instead of about 190 ms).
  const profile = prepareSlantPathP676Annex1({
    frequencyGHz: frequencyHz / 1e9,
    lowerHeightKm: stationHeightKm,
    upperHeightKm: 100,
    surfaceWaterVapourDensityGm3: rhoGm3,
    layering: 'scaled',
  });
  for (let i = 0; i < n; i++) lnA[i] = Math.log(profile.attenuationAt(ELEVATION_GRID_DEG[i]).attenuationDb);
  // natural cubic spline, tridiagonal solve
  const x = ELEVATION_GRID_DEG;
  const y2 = new Float64Array(n);
  const u = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const sig = (x[i] - x[i - 1]) / (x[i + 1] - x[i - 1]);
    const p = sig * y2[i - 1] + 2;
    y2[i] = (sig - 1) / p;
    const d = (lnA[i + 1] - lnA[i]) / (x[i + 1] - x[i]) - (lnA[i] - lnA[i - 1]) / (x[i] - x[i - 1]);
    u[i] = ((6 * d) / (x[i + 1] - x[i - 1]) - sig * u[i - 1]) / p;
  }
  for (let k = n - 2; k >= 0; k--) y2[k] = y2[k] * y2[k + 1] + u[k];
  return { lnA, y2 };
}

/** Direct P.676-13 Annex 1 ground-to-space attenuation (dB). Exact but about 3 ms per call. */
export function annex1GasAttenuationDb(frequencyHz: number, elevationDeg: number, stationHeightKm: number, rhoGm3 = GAS_SURFACE_WATER_VAPOUR_GM3): number {
  return annex1(frequencyHz, elevationDeg, stationHeightKm, rhoGm3);
}

function annex1(frequencyHz: number, elevationDeg: number, stationHeightKm: number, rhoGm3: number): number {
  return slantPathGasAttenuationP676Annex1({
    frequencyGHz: frequencyHz / 1e9,
    elevationDeg,
    lowerHeightKm: stationHeightKm,
    upperHeightKm: 100,
    surfaceWaterVapourDensityGm3: rhoGm3,
    layering: 'scaled',
  }).attenuationDb;
}

/** Number of cached (frequency, height) tables; for tests and diagnostics. */
export function gasTableCount(): number {
  return tables.size;
}

/** Drop every cached table. */
export function clearGasTables(): void {
  tables.clear();
}

/**
 * Clear-sky gaseous attenuation (dB) of a ground-to-space path: P.676-13 Annex 1, P.835-6 reference atmosphere
 * with the station's surface water-vapour density (default 7.5 g/m^3, the P.835-6 global mean; rounded to 0.01 for
 * the table key), from the station height to 100 km, tabulated per elevation and interpolated
 * (natural cubic spline of ln A over the elevation grid).
 *
 * Domain: 1 GHz to 1000 GHz (P.676-13), elevation 0 to 90 degrees. Outside it this throws RangeError, except that
 * below 1 GHz it returns 0 dB (explicit, not a clamp). The game has carriers there (137.1 and 139.0 MHz weather
 * downlinks, seen down to 1 degree elevation). P.676-13 does not cover them. Annex 1 at its 1 GHz floor is 0.031 dB
 * at zenith and 0.96 dB at 1 degree elevation; gas absorption below 1 GHz is smaller (oxygen and water-vapour line
 * wings and the dry continuum fall roughly with f^2, which would put 137 MHz near 0.02 dB at 1 degree), so 0 dB
 * understates by a few hundredths of a dB at worst. The old heuristic charged 0.01 to 0.03 dB there.
 */
export function gasAttenuationDb(frequencyHz: number, elevationDeg: number, stationHeightKm = 0, surfaceWaterVapourGm3 = GAS_SURFACE_WATER_VAPOUR_GM3): number {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) throw new RangeError(`gas attenuation needs a positive frequency, got ${frequencyHz}`);
  if (!Number.isFinite(surfaceWaterVapourGm3) || surfaceWaterVapourGm3 < 0)
    throw new RangeError(`gas attenuation needs a non-negative water-vapour density, got ${surfaceWaterVapourGm3}`);
  if (!(elevationDeg >= -1e-9 && elevationDeg <= 90 + 1e-9)) throw new RangeError(`gas attenuation elevation must be 0-90 deg, got ${elevationDeg}`);
  if (frequencyHz < GAS_MIN_FREQUENCY_HZ - GAS_FREQUENCY_STEP_HZ) return 0;
  if (frequencyHz > GAS_MAX_FREQUENCY_HZ) throw new RangeError(`gas attenuation frequency above P.676-13 limit, got ${frequencyHz} Hz`);
  const el = Math.min(90, Math.max(0, elevationDeg));
  const fKey = Math.min(GAS_MAX_FREQUENCY_HZ, Math.max(GAS_MIN_FREQUENCY_HZ, Math.round(frequencyHz / GAS_FREQUENCY_STEP_HZ) * GAS_FREQUENCY_STEP_HZ));
  const hKm = Math.min(99, Math.max(0, Math.round(stationHeightKm * 1000) / 1000));
  const rho = Math.round(surfaceWaterVapourGm3 * 100) / 100;
  const key = `${fKey}|${hKm}|${rho}`;
  let table = tables.get(key);
  if (!table) {
    if (tables.size >= MAX_TABLES) tables.delete(tables.keys().next().value as string);
    table = buildTable(fKey, hKm, rho);
    tables.set(key, table);
  }
  const x = ELEVATION_GRID_DEG;
  let lo = 0;
  let hi = x.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (x[mid] > el) hi = mid;
    else lo = mid;
  }
  const h = x[hi] - x[lo];
  const a = (x[hi] - el) / h;
  const b = (el - x[lo]) / h;
  const lnA = a * table.lnA[lo] + b * table.lnA[hi] + (((a * a * a - a) * table.y2[lo] + (b * b * b - b) * table.y2[hi]) * (h * h)) / 6;
  return Math.exp(lnA);
}
