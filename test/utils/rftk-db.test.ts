import { dbToLinearAmplitude, dbToLinearPower, linearAmplitudeToDb, linearPowerToDb } from '@app/utils/rftk-db';
import { describe, expect, it } from 'vitest';

describe('rftk-db wrappers', () => {
  it('amplitude conversions match the inline forms', () => {
    for (const x of [0.001, 0.5, 1, 3.7, 1e6]) {
      expect(linearAmplitudeToDb(x)).toBe(20 * Math.log10(x));
    }
    for (const db of [-120, -3, 0, 6.02, 40]) {
      expect(dbToLinearAmplitude(db)).toBe(10 ** (db / 20));
    }
  });

  it('amplitude edge cases follow Math.log10', () => {
    expect(linearAmplitudeToDb(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(linearAmplitudeToDb(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(linearAmplitudeToDb(Number.NaN)).toBeNaN();
    expect(linearAmplitudeToDb(-2)).toBeNaN();
    expect(dbToLinearAmplitude(Number.NaN)).toBeNaN();
    expect(dbToLinearAmplitude(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it('power edge cases follow the inline forms', () => {
    expect(linearPowerToDb(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(linearPowerToDb(-1)).toBeNaN();
    expect(dbToLinearPower(Number.NaN)).toBeNaN();
    expect(dbToLinearPower(30)).toBe(10 ** 3);
  });
});
