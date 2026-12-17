import tableFile from '@app/simulation/data/gas-attenuation-table.json';
import {
  clearGasTables,
  GAS_FREQUENCY_GUARD_HZ,
  GAS_MAX_FREQUENCY_HZ,
  GAS_MIN_FREQUENCY_HZ,
  gasAttenuationDb,
  gasTableCount,
  gasTableHeightsM,
  gasTableProblem,
} from '@app/simulation/gas-loss';
import { decodeGasTable, encodeFloat32Base64, frequencySlice, type GasTable, type GasTableFile, interpolateLnAttenuation, sliceAtElevation } from '@app/simulation/gas-table';
import { beforeEach, describe, expect, it } from 'vitest';

// The accuracy of the table against direct Annex 1 needs the private line tables and is tested in
// src/private/app/test/gas-table.private.test.ts. These tests cover the lookup mechanics and the file.

const file = tableFile as unknown as GasTableFile;

function syntheticTable(fn: (lnF: number, el: number) => number, f: number[], e: number[]): { table: GasTable; values: Float32Array } {
  const values = new Float32Array(f.length * e.length);
  f.forEach((fv, i) =>
    e.forEach((ev, j) => {
      values[i * e.length + j] = fn(Math.log(fv), ev);
    })
  );
  const frequencyHz = Float64Array.from(f);
  return {
    values,
    table: {
      frequencyHz,
      lnFrequency: frequencyHz.map(Math.log),
      elevationDeg: Float64Array.from(e),
      values: new Map(),
      profiles: [],
      minFrequencyHz: f[0],
      maxFrequencyHz: f[f.length - 1],
      minElevationDeg: e[0],
      maxElevationDeg: e[e.length - 1],
    },
  };
}

describe('gas table interpolation mechanics', () => {
  // Non-uniform knots on purpose.
  const F = [1e9, 1.4e9, 2.5e9, 3e9, 7e9, 12e9, 31e9];
  const E = [1, 2, 5, 9, 20, 45, 90];

  it('reproduces any cubic in (ln f, elevation) exactly, in every interval including the end ones', () => {
    const cubic = (lf: number, el: number) => 0.3 - 0.2 * lf + 0.05 * lf ** 2 - 0.004 * lf ** 3 + 0.01 * el - 0.0002 * el ** 2 + 1e-6 * el ** 3 + 0.003 * lf * el;
    const { table, values } = syntheticTable(cubic, F, E);
    for (const f of [1e9, 1.1e9, 1.9e9, 2.7e9, 5e9, 9e9, 20e9, 31e9]) {
      for (const el of [1, 1.5, 3, 7, 14, 30, 70, 90]) {
        expect(interpolateLnAttenuation(table, values, f, el)).toBeCloseTo(cubic(Math.log(f), el), 4);
      }
    }
  });

  it('returns the stored value at a knot', () => {
    const { table, values } = syntheticTable((lf, el) => Math.sin(lf) + Math.cos(el / 10), F, E);
    for (let i = 0; i < F.length; i++) {
      for (let j = 0; j < E.length; j++) {
        expect(interpolateLnAttenuation(table, values, F[i], E[j])).toBeCloseTo(values[i * E.length + j], 5);
      }
    }
  });

  it('a frequency slice then an elevation lookup equals the one-step lookup', () => {
    const { table, values } = syntheticTable((lf, el) => Math.sin(lf * 1.3) * Math.log(el + 1), F, E);
    for (const [f, el] of [
      [1.2e9, 1.3],
      [4e9, 6.5],
      [25e9, 80],
    ]) {
      expect(sliceAtElevation(table, frequencySlice(table, values, f), el)).toBeCloseTo(interpolateLnAttenuation(table, values, f, el), 10);
    }
  });

  it('float32 base64 round-trips', () => {
    const v = [Math.log(0.0312), -3.5, 4.25, 0];
    const back = new Float32Array(Uint8Array.from(atob(encodeFloat32Base64(v)), (c) => c.charCodeAt(0)).buffer);
    v.forEach((x, i) => expect(back[i]).toBeCloseTo(x, 6));
  });
});

describe('gas attenuation table file', () => {
  it('has explicit axes, keyed heights and profile, and a header that matches the data', () => {
    expect(file.format).toBe('signalrange-gas-attenuation-table');
    expect(file.header.grid.frequencyKnots).toBe(file.axes.frequencyHz.length);
    expect(file.header.grid.elevationKnots).toBe(file.axes.elevationDeg.length);
    expect(file.header.grid.values).toBe(file.axes.frequencyHz.length * file.axes.elevationDeg.length * file.profiles.flatMap((p) => p.heights).length);
    expect(file.header.rftkCommit).toMatch(/^[0-9a-f]{40}$/u);
    expect(file.header.sourceFiles.every((s) => /^[0-9a-f]{64}$/u.test(s.sha256))).toBe(true);
    expect(file.header.measuredError.perProfileHeight).toHaveLength(file.profiles[0].heights.length);
    for (const e of file.header.measuredError.perProfileHeight) {
      expect(e.maxToleranceFraction).toBeLessThanOrEqual(file.header.tolerance.fractionOfTolerance);
    }
    expect(file.axes.frequencyHz[0]).toBe(GAS_MIN_FREQUENCY_HZ);
    expect(file.axes.frequencyHz.at(-1)).toBe(GAS_MAX_FREQUENCY_HZ);
    expect([...file.axes.frequencyHz].sort((a, b) => a - b)).toEqual(file.axes.frequencyHz);
    expect([...file.axes.elevationDeg].sort((a, b) => a - b)).toEqual(file.axes.elevationDeg);
    expect(() => decodeGasTable(file)).not.toThrow();
  });

  it('is under 1 MB and carries no line parameters', () => {
    const text = JSON.stringify(tableFile);
    expect(text.length).toBeLessThan(1_000_000);
    expect(Object.keys(file).sort()).toEqual(['axes', 'format', 'formatVersion', 'header', 'profiles']);
    expect(text).not.toMatch(/\bf0\b|lineStrength|"oxygen"|"waterVapour"/u);
  });

  it('holds positive, finite attenuation that falls with elevation and rises toward the 22 GHz line', () => {
    const t = decodeGasTable(file);
    for (const v of t.values.values()) {
      for (const x of v) {
        expect(Number.isFinite(x)).toBe(true);
      }
    }
    expect(gasAttenuationDb(11.7e9, 1)).toBeGreaterThan(gasAttenuationDb(11.7e9, 30));
    expect(gasAttenuationDb(22.235e9, 30)).toBeGreaterThan(gasAttenuationDb(15e9, 30));
    expect(gasAttenuationDb(22.235e9, 30, 2.1)).toBeLessThan(gasAttenuationDb(22.235e9, 30, 0));
  });
});

describe('gasAttenuationDb (tabulated)', () => {
  beforeEach(() => clearGasTables());

  it('returns the 0 dB behaviour below 1 GHz and the 1 GHz knot inside the 100 kHz guard', () => {
    expect(gasAttenuationDb(137.1e6, 1)).toBe(0);
    expect(gasAttenuationDb(999.8e6, 10)).toBe(0);
    expect(gasAttenuationDb(1e9 - GAS_FREQUENCY_GUARD_HZ / 2, 10)).toBeCloseTo(gasAttenuationDb(1e9, 10), 12);
  });

  it('answers at the ends of the supported range', () => {
    for (const f of [1e9, 31e9]) {
      for (const el of [1, 90]) {
        expect(gasAttenuationDb(f, el)).toBeGreaterThan(0);
      }
    }
  });

  it('throws, never clamps, for unsupported inputs', () => {
    expect(() => gasAttenuationDb(31.001e9, 10)).toThrow(RangeError);
    expect(() => gasAttenuationDb(40e9, 10)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, 0.99)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, 0)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, 90.5)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, -1)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, Number.NaN)).toThrow(RangeError);
    expect(() => gasAttenuationDb(Number.NaN, 10)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, 10, 0.1)).toThrow(/no station height/u);
    expect(() => gasAttenuationDb(11.7e9, 10, 0, 12)).toThrow(/water-vapour/u);
    expect(() => gasAttenuationDb(11.7e9, 10, 100)).toThrow(RangeError);
  });

  it('accepts every height the table holds, given in km as callers do', () => {
    for (const m of gasTableHeightsM()) {
      expect(gasAttenuationDb(11.7e9, 10, m / 1000)).toBeGreaterThan(0);
    }
  });

  it('gasTableProblem names what gasAttenuationDb would throw on', () => {
    expect(gasTableProblem(11.7e9, 10, 0)).toBeNull();
    expect(gasTableProblem(137e6, 10, 0)).toBeNull();
    expect(gasTableProblem(35e9, 10, 0)).toMatch(/above/u);
    expect(gasTableProblem(11.7e9, 10, 0.123)).toMatch(/no station height/u);
  });

  it('caches one slice per frequency and height, shared by every elevation', () => {
    for (let el = 1; el <= 90; el += 3) {
      gasAttenuationDb(11.7e9, el, 0.18);
    }
    expect(gasTableCount()).toBe(1);
    gasAttenuationDb(11.7e9, 30, 0.4);
    expect(gasTableCount()).toBe(2);
    for (let i = 0; i < 400; i++) {
      gasAttenuationDb(11.7e9 + i * 1000, 30, 0);
    }
    expect(gasTableCount()).toBeLessThanOrEqual(256);
  });
});
