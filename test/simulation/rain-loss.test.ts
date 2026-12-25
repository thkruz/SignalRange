import { annualRainLossDb, liveRainLossDb, type RainClimatePath } from '@app/simulation/rain-loss';
import { createSiteEnvironment } from '@app/simulation/site-environment';
import { rainLossDb } from '@klgs/rf-environment';
import { describe, expect, it } from 'vitest';

const KU_HZ = 12e9;
const RAIN_MM_H = 25;
const LINEAR_TILT_DEG = 20;
const LOW_DEG = [1, 4.9];

const site = () => {
  const environment = createSiteEnvironment();
  environment.restore({ rainRateMmH: RAIN_MM_H });

  return environment;
};
const path = (elDeg: number) => ({ id: 's', kind: 'space' as const, direction: { azDeg: 0, elDeg }, rangeKm: 2000, dopplerFactor: 1 });

describe('rain fade below 5 degrees elevation', () => {
  const climate = (elevationDeg: number): RainClimatePath => ({
    frequencyGHz: 12,
    elevationDeg,
    tiltDeg: LINEAR_TILT_DEG,
    latitudeDeg: 53,
    stationHeightKm: 0,
    rainHeightKm: 2.5,
    rainRate001MmH: 30,
    percent: 0.1,
  });

  it.each(LOW_DEG)('at %f degrees every fade is the fade at 5 degrees', (elDeg) => {
    const env = site();
    expect(liveRainLossDb(env.config, KU_HZ, elDeg, RAIN_MM_H, LINEAR_TILT_DEG)).toBe(rainLossDb(env.config, KU_HZ, 5, RAIN_MM_H, LINEAR_TILT_DEG));
    expect(annualRainLossDb(climate(elDeg))).toBe(annualRainLossDb(climate(5)));
    expect(env.pathLoss(path(elDeg), KU_HZ, LINEAR_TILT_DEG).rainDb).toBe(env.pathLoss(path(5), KU_HZ, LINEAR_TILT_DEG).rainDb);

    const [low, at5] = [elDeg, 5].map((el) => env.noiseInput({ azDeg: 0, elDeg: el }, KU_HZ, LINEAR_TILT_DEG));
    expect(low.rainAttenuationDb).toBe(at5.rainAttenuationDb);
    expect(low.carrierRainAttenuationDb).toBe(at5.carrierRainAttenuationDb);
  });

  it('is unchanged at 5 and 6 degrees, and 6 fades less than 5', () => {
    const env = site();
    for (const el of [5, 6]) {
      const klgs = rainLossDb(env.config, KU_HZ, el, RAIN_MM_H, LINEAR_TILT_DEG);
      expect(liveRainLossDb(env.config, KU_HZ, el, RAIN_MM_H, LINEAR_TILT_DEG)).toBe(klgs);
      expect(env.pathLoss(path(el), KU_HZ, LINEAR_TILT_DEG).rainDb).toBe(klgs);
    }
    expect(annualRainLossDb(climate(6))).toBeLessThan(annualRainLossDb(climate(5)));
    expect(env.pathLoss(path(6), KU_HZ).rainDb).toBeLessThan(env.pathLoss(path(5), KU_HZ).rainDb);
  });

  it('keeps gas at the true elevation, adds up, and holds the uplink and the cross-polar loss to the same fade', () => {
    const env = site();
    const [low, at5] = [1, 5].map((el) => env.pathLoss(path(el), KU_HZ, LINEAR_TILT_DEG));
    expect(low.gasDb).toBeGreaterThan(at5.gasDb);
    expect(low.totalDb).toBeCloseTo(low.freeSpaceDb + low.gasDb + low.rainDb, 12);

    const [sent] = env.uplink([{ frequency: KU_HZ, power: 60, polarization: 'RHCP' } as never], { ...path(1), pointingLossDb: () => 0 });
    expect(sent.power).toBeCloseTo(60 - env.pathLoss(path(1), KU_HZ, 45).totalDb, 9);
    // Equation 76 also has an elevation term; from 1 to 5 degrees it moves less than 0.1 dB
    expect(env.rainXpdDb(KU_HZ, 1, LINEAR_TILT_DEG)).toBeCloseTo(env.rainXpdDb(KU_HZ, 5, LINEAR_TILT_DEG) as number, 0);
  });

  it('is 0 at and below the horizon', () => {
    const { config } = site();
    for (const el of [0, -3]) expect(liveRainLossDb(config, KU_HZ, el, RAIN_MM_H)).toBe(0);
  });
});
