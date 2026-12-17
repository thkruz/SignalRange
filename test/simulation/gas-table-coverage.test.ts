import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { GAS_MAX_FREQUENCY_HZ, GAS_MIN_FREQUENCY_HZ, gasTableHeightsM, gasTableProblem } from '@app/simulation/gas-loss';
import { describe, expect, it } from 'vitest';

/**
 * Build-time coverage check for the precomputed gas-attenuation table. It enumerates the inputs the game can hand
 * to `gasAttenuationDb` and fails if any lies outside the table:
 *  - every station height in campaign data (objects with latitude, longitude and elevation in metres),
 *  - every explicit surface water-vapour density,
 *  - every frequency written in campaign data (any numeric `frequency`-like field from 100 MHz up, in Hz),
 *  - every antenna band limit in `ANTENNA_CONFIGS`,
 *  - each of those frequencies shifted by the largest Doppler a carrier can get.
 * Frequencies below 1 GHz are fine (0 dB by design); anything above 31 GHz fails here.
 *
 * Largest Doppler: orbital speed of the fastest campaign orbit plus Earth rotation, over c. Measured from every TLE in
 * campaign data and the test fixtures (perigee speed 8.2 km/s at worst); a bound for any bound orbit is escape speed
 * 11.2 km/s at the surface plus 0.47 km/s, 3.9e-5. The test uses 4e-5.
 */
const MAX_DOPPLER_RELATIVE = 4e-5;
/** Elevation extremes every call site uses (they clamp to 1 degree and never exceed 90). */
const ELEVATIONS_DEG = [1, 90];

const modules = import.meta.glob('../../src/campaigns/**/*.ts', { eager: true }) as Record<string, Record<string, unknown>>;

interface Found {
  heightsM: Map<number, string>;
  rho: Map<number, string>;
  frequenciesHz: Map<number, string>;
}

function walk(value: unknown, where: string, found: Found, seen: WeakSet<object>, depth: number): void {
  if (depth > 12 || value === null || typeof value !== 'object') {
    return;
  }
  if (seen.has(value as object)) {
    return;
  }
  seen.add(value as object);
  if (Array.isArray(value)) {
    value.forEach((v, i) => walk(v, `${where}[${i}]`, found, seen, depth + 1));
    return;
  }
  const o = value as Record<string, unknown>;
  if (typeof o.latitude === 'number' && typeof o.longitude === 'number' && typeof o.elevation === 'number') {
    found.heightsM.set(o.elevation, where);
  }
  for (const [k, v] of Object.entries(o)) {
    if (k === 'surfaceWaterVapourGm3' && typeof v === 'number') {
      found.rho.set(v, `${where}.${k}`);
    }
    // Doppler-free carrier frequencies, Hz (fields in MHz or IF-only fields are small and ignored by the 100 MHz floor)
    if (/^frequency$/iu.test(k) && typeof v === 'number' && v >= 1e8) {
      found.frequenciesHz.set(v, `${where}.${k}`);
    }
    walk(v, `${where}.${k}`, found, seen, depth + 1);
  }
}

function enumerateCampaignInputs(): Found {
  const found: Found = { heightsM: new Map(), rho: new Map(), frequenciesHz: new Map() };
  const seen = new WeakSet<object>();
  for (const [file, mod] of Object.entries(modules)) {
    for (const [name, value] of Object.entries(mod)) {
      walk(value, `${file.replace('../../src/campaigns/', '')}:${name}`, found, seen, 0);
    }
  }
  return found;
}

describe('gas attenuation table covers every scenario and equipment input', () => {
  const found = enumerateCampaignInputs();

  it('finds campaign data to check (guards the enumeration itself)', () => {
    expect(Object.keys(modules).length).toBeGreaterThan(50);
    expect(found.heightsM.size).toBeGreaterThanOrEqual(8);
    expect(found.frequenciesHz.size).toBeGreaterThan(30);
  });

  it('every station height in campaign data is in the table', () => {
    const held = new Set(gasTableHeightsM());
    const missing = [...found.heightsM].filter(([m]) => !held.has(m)).map(([m, where]) => `${m} m at ${where}`);
    expect(missing, 'add these heights to HEIGHTS_M in src/private/app/gas-table/generate.ts and regenerate').toEqual([]);
  });

  it('no campaign sets a surface water-vapour density other than the 7.5 g/m3 the table holds', () => {
    const other = [...found.rho].filter(([v]) => v !== 7.5).map(([v, where]) => `${v} at ${where}`);
    expect(other).toEqual([]);
  });

  it('every campaign carrier frequency, with Doppler, is inside the table or below 1 GHz', () => {
    const bad: string[] = [];
    for (const [f, where] of found.frequenciesHz) {
      for (const shifted of [f, f * (1 - MAX_DOPPLER_RELATIVE), f * (1 + MAX_DOPPLER_RELATIVE)]) {
        for (const el of ELEVATIONS_DEG) {
          const p = gasTableProblem(shifted, el, 0);
          if (p) {
            bad.push(`${f} Hz at ${where}: ${p}`);
          }
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });

  it('every antenna band limit is inside the table or below 1 GHz', () => {
    const bad: string[] = [];
    for (const [key, cfg] of Object.entries(ANTENNA_CONFIGS)) {
      for (const f of [cfg.minRxFrequency, cfg.maxRxFrequency, cfg.minTxFrequency, cfg.maxTxFrequency]) {
        for (const shifted of [f, f * (1 + MAX_DOPPLER_RELATIVE)]) {
          const p = gasTableProblem(shifted, 1, 0);
          if (p) {
            bad.push(`${key} ${f} Hz: ${p}`);
          }
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });

  it('the BUC upconverter cannot take a carrier past the table (LO knob 6000-7500 MHz, modem IF 950-2150 MHz)', () => {
    expect(gasTableProblem(7500e6 + 2150e6, 1, 0)).toBeNull();
    expect(GAS_MAX_FREQUENCY_HZ).toBeGreaterThan(7500e6 + 2150e6);
    expect(GAS_MIN_FREQUENCY_HZ).toBe(1e9);
  });
});
