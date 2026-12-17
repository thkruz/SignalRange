// Clear-sky gaseous attenuation of a ground-to-space path, from a precomputed table.
//
// The table (`data/gas-attenuation-table.json`) was computed offline from ITU-R P.676-13 Annex 1 (line-by-line slant
// path, P.835-6 reference atmosphere, 100 km upper height) by the private generator `src/private/app/gas-table/generate.ts`.
// The app ships only the computed attenuation, never the line parameters, and makes no call into rftk at runtime.
// The lookup is an approximation of Annex 1, not part of the Recommendation: its measured error against direct Annex 1
// calls is in the table header and is bounded by `src/private/app/test/gas-table.private.test.ts` (private data) to
// max(0.005 dB, 0.2 %).
//
// Supported inputs (owner decision 2026-12-16): frequency 1 to 31 GHz, elevation 1 to 90 degrees, the station heights
// the table was built for, surface water vapour 7.5 g/m^3. Anything else throws RangeError; nothing is clamped or
// extrapolated. Below 1 GHz the result is 0 dB (explicit, see `gasAttenuationDb`).
import tableFile from './data/gas-attenuation-table.json';
import { decodeGasTable, frequencySlice, type GasTable, type GasTableFile, sliceAtElevation } from './gas-table';

/** P.835-6 section 1.1 global mean surface water-vapour density, g/m^3. The only humidity the table holds. */
export const GAS_SURFACE_WATER_VAPOUR_GM3 = 7.5;
/** Lower end of the tabulated frequency range, Hz (P.676-13 starts here; below it gas absorption is not modelled). */
export const GAS_MIN_FREQUENCY_HZ = 1e9;
/** Upper end of the tabulated frequency range, Hz. Above it `gasAttenuationDb` throws. */
export const GAS_MAX_FREQUENCY_HZ = 31e9;
/** Tabulated elevation range, degrees. */
export const GAS_MIN_ELEVATION_DEG = 1;
export const GAS_MAX_ELEVATION_DEG = 90;
/**
 * A carrier within this many Hz below 1 GHz is read at the 1 GHz knot (not 0 dB): Doppler on a 1 GHz carrier is under
 * 40 kHz. It is the same 100 kHz guard the previous 100 kHz-quantised implementation had. Explicit, not a clamp of
 * an out-of-range input: the guard is far below the table's own frequency resolution at 1 GHz.
 */
export const GAS_FREQUENCY_GUARD_HZ = 1e5;
/** Elevation epsilon for floating-point noise at the table ends (degrees). */
const ELEVATION_EPSILON_DEG = 1e-9;

let loaded: GasTable | null = null;
function table(): GasTable {
  if (!loaded) {
    loaded = decodeGasTable(tableFile as unknown as GasTableFile);
  }
  return loaded;
}

/** Cached frequency slices: ln A over the elevation knots at one carrier frequency (several calls per frame share it). */
const slices = new Map<string, Float64Array>();
/** Cache limit: Doppler-shifted carriers produce many distinct frequencies. Oldest entries go first. */
const MAX_SLICES = 256;

/** Station heights (whole metres) the table holds for the default water-vapour profile. */
export function gasTableHeightsM(): readonly number[] {
  return table().profiles[0].heightsM;
}

/** Number of cached frequency slices; for tests and diagnostics. */
export function gasTableCount(): number {
  return slices.size;
}

/** Drop every cached slice. */
export function clearGasTables(): void {
  slices.clear();
}

interface Resolved {
  profileId: string;
  heightM: number;
}

/** Why an input is outside the table, or null (with the resolved profile and height key). Frequencies below 1 GHz are not covered either. */
function resolve(frequencyHz: number, elevationDeg: number, stationHeightKm: number, rhoGm3: number): { problem: string } | Resolved {
  const t = table();
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) {
    return { problem: `gas attenuation needs a positive frequency, got ${frequencyHz}` };
  }
  if (!Number.isFinite(rhoGm3) || rhoGm3 < 0) {
    return { problem: `gas attenuation needs a non-negative water-vapour density, got ${rhoGm3}` };
  }
  if (!(elevationDeg >= GAS_MIN_ELEVATION_DEG - ELEVATION_EPSILON_DEG && elevationDeg <= GAS_MAX_ELEVATION_DEG + ELEVATION_EPSILON_DEG)) {
    return { problem: `gas attenuation elevation must be ${GAS_MIN_ELEVATION_DEG}-${GAS_MAX_ELEVATION_DEG} deg (the table's range), got ${elevationDeg}` };
  }
  if (frequencyHz > GAS_MAX_FREQUENCY_HZ) {
    return { problem: `gas attenuation frequency ${frequencyHz} Hz is above the table's ${GAS_MAX_FREQUENCY_HZ / 1e9} GHz limit` };
  }
  const rho = Math.round(rhoGm3 * 100) / 100;
  const profile = t.profiles.find((p) => p.waterVapourGm3 === rho);
  if (!profile) {
    return { problem: `gas attenuation table has water-vapour profiles ${t.profiles.map((p) => p.waterVapourGm3).join(', ')} g/m3, not ${rhoGm3}` };
  }
  const heightM = Math.round(stationHeightKm * 1000);
  if (!Number.isFinite(heightM) || !profile.heightsM.includes(heightM) || Math.abs(stationHeightKm * 1000 - heightM) > 1e-6) {
    return { problem: `gas attenuation table has no station height ${stationHeightKm} km (heights in m: ${profile.heightsM.join(', ')})` };
  }
  return { profileId: profile.id, heightM };
}

/**
 * Null when `gasAttenuationDb` can answer the input (a number, or 0 dB below 1 GHz), otherwise the reason it throws.
 * The build-time coverage check (`test/simulation/gas-table-coverage.test.ts`) uses it.
 */
export function gasTableProblem(frequencyHz: number, elevationDeg: number, stationHeightKm = 0, surfaceWaterVapourGm3 = GAS_SURFACE_WATER_VAPOUR_GM3): string | null {
  const r = resolve(frequencyHz, elevationDeg, stationHeightKm, surfaceWaterVapourGm3);
  return 'problem' in r ? r.problem : null;
}

/**
 * Clear-sky gaseous attenuation (dB) of a ground-to-space path, P.676-13 Annex 1 with the P.835-6 reference atmosphere
 * (surface water-vapour density 7.5 g/m^3) from the station height to 100 km, read from the precomputed table (local
 * cubic interpolation of ln A in ln f and elevation).
 *
 * Domain: 1 to 31 GHz, elevation 1 to 90 degrees, a station height the table holds, water vapour 7.5 g/m^3. Outside it
 * this throws RangeError, with one exception: below 1 GHz (less the 100 kHz guard) it returns 0 dB, explicitly. The game
 * has carriers there (137.1 and 139.0 MHz weather downlinks). P.676-13 does not cover them. Annex 1 at its 1 GHz floor
 * is 0.031 dB at zenith and 0.96 dB at 1 degree elevation; gas absorption below 1 GHz is smaller (oxygen and
 * water-vapour line wings and the dry continuum fall roughly with f^2, which would put 137 MHz near 0.02 dB at
 * 1 degree), so 0 dB understates by a few hundredths of a dB at worst.
 */
export function gasAttenuationDb(frequencyHz: number, elevationDeg: number, stationHeightKm = 0, surfaceWaterVapourGm3 = GAS_SURFACE_WATER_VAPOUR_GM3): number {
  const r = resolve(frequencyHz, elevationDeg, stationHeightKm, surfaceWaterVapourGm3);
  if ('problem' in r) {
    throw new RangeError(r.problem);
  }
  if (frequencyHz < GAS_MIN_FREQUENCY_HZ - GAS_FREQUENCY_GUARD_HZ) {
    return 0;
  }
  const f = Math.max(GAS_MIN_FREQUENCY_HZ, frequencyHz); // within the guard only
  const el = Math.min(GAS_MAX_ELEVATION_DEG, Math.max(GAS_MIN_ELEVATION_DEG, elevationDeg)); // within the epsilon only
  const t = table();
  const key = `${r.profileId}|${r.heightM}|${f}`;
  let slice = slices.get(key);
  if (!slice) {
    if (slices.size >= MAX_SLICES) {
      slices.delete(slices.keys().next().value as string);
    }
    slice = frequencySlice(t, t.values.get(`${r.profileId}|${r.heightM}`) as Float32Array, f);
    slices.set(key, slice);
  }
  return Math.exp(sliceAtElevation(t, slice, el));
}
