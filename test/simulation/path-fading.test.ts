import { ANTENNA_CONFIG_KEYS } from '@app/equipment/antenna/antenna-config-keys';
import { AntennaCore } from '@app/equipment/antenna/antenna-core';
import { SignalOrigin } from '@app/signal-origin';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { createSiteEnvironment } from '@app/simulation/site-environment';
import type { RfSignal } from '@app/types';
import type { PathEnvironment } from '@klgs/rf-environment';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: { getInstance: () => ({ satellites: [], groundStations: [], getSatByNoradId: () => undefined }), destroy: () => undefined },
}));

const F = 11.7e9;
const EL = 30;

const carrier = (over: Partial<RfSignal> = {}): RfSignal =>
  ({
    signalId: 'd',
    serverId: 1,
    noradId: 7,
    frequency: F,
    power: 85,
    polarization: 'H',
    rotation: 0,
    bandwidth: 1e6,
    origin: SignalOrigin.SATELLITE_TX,
    ...over,
  }) as unknown as RfSignal;

class FadingDish extends AntennaCore {
  downlinks: RfSignal[] = [carrier()];
  protected override addListeners_(): void {
    // headless
  }
  syncDomWithState(): void {
    // headless
  }
  draw(): void {
    // headless
  }
  override get rxSignals() {
    const view = { az: 180, el: EL, rangeKm: 38_000, predictedAz: 180, predictedEl: EL, txSignal: this.downlinks, rotation: 0, dopplerFactor: 1 };
    return this.downlinks.map((signal) => ({ sat: { noradId: 7 }, signal, view })) as unknown as AntennaCore['rxSignals'];
  }
  powerDbm(): number {
    (this as unknown as { updateRxSignals_: () => void }).updateRxSignals_();
    return this.state.rxSignalsIn[0].power as number;
  }
}

function dish(environment: PathEnvironment, key: ANTENNA_CONFIG_KEYS): FadingDish {
  const antenna = new FadingDish(key, { azimuth: 180, elevation: EL, polarization: 0 } as never, 1, 1);
  antenna.attachStationLocation(44, -72, 0, undefined, environment);
  return antenna;
}

const SMALL = ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR;
const LARGE = ANTENNA_CONFIG_KEYS.KU_BAND_9M_LIMIT;

/** The fade each antenna sees once a second, dB, positive is weaker. The antennas are read at the same instants. */
function fadesOf(antennas: readonly FadingDish[], keys: readonly ANTENNA_CONFIG_KEYS[], seconds = 300): number[][] {
  const clear = keys.map((key) => dish(createSiteEnvironment(), key).powerDbm());
  const fades: number[][] = antennas.map(() => []);
  for (let s = 0; s < seconds; s++) {
    antennas.forEach((antenna, i) => {
      fades[i].push(clear[i] - antenna.powerDbm());
    });
    SimClock.advanceRun(1000);
  }
  return fades;
}

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const deviation = (values: readonly number[]) => Math.sqrt(mean(values.map((value) => (value - mean(values)) ** 2)));
const correlation = (a: readonly number[], b: readonly number[]) => mean(a.map((value, i) => (value - mean(a)) * (b[i] - mean(b)))) / (deviation(a) * deviation(b));

/** ITU-R P.618 section 2.4.1: standard deviation of the scintillation, dB */
function expectedSigmaDb(fGHz: number, elDeg: number, diameterM: number, efficiency: number, nWet: number): number {
  const sinEl = Math.sin((elDeg * Math.PI) / 180);
  const pathM = (2 * 1000) / (Math.sqrt(sinEl ** 2 + 2.35e-4) + sinEl);
  const x = (1.22 * efficiency * diameterM ** 2 * fGHz) / pathM;
  const averaging = Math.sqrt(3.86 * (x ** 2 + 1) ** (11 / 12) * Math.sin((11 / 6) * Math.atan(1 / x)) - 7.08 * x ** (5 / 6));
  return ((3.6e-3 + 1e-4 * nWet) * fGHz ** (7 / 12) * averaging) / sinEl ** 1.2;
}

/** One run of a station, from its seed */
function stationFades(seed: number, stationId: string): number[] {
  SimClock.reset();
  Rng.setSeed(seed);
  return fadesOf([dish(createSiteEnvironment({ stationId }), SMALL)], [SMALL])[0];
}

describe('scintillation on the satellite paths into a station', () => {
  beforeEach(() => {
    SimClock.reset();
    Rng.setSeed(1234);
  });

  afterEach(() => {
    SimClock.reset();
    Rng.reset();
  });

  it('two dishes at one site fade together, the larger one less', () => {
    const environment = createSiteEnvironment({ stationId: 'VT-01' });
    const [small, large] = fadesOf([dish(environment, SMALL), dish(environment, LARGE)], [SMALL, LARGE]);
    expect(correlation(small, large)).toBeCloseTo(1, 6);
    expect(deviation(large)).toBeGreaterThan(0);
    expect(deviation(large)).toBeLessThan(deviation(small));
  });

  it('two sites do not fade together', () => {
    const keys = [SMALL, SMALL];
    const [vt, me] = fadesOf([dish(createSiteEnvironment({ stationId: 'VT-01' }), SMALL), dish(createSiteEnvironment({ stationId: 'ME-02' }), SMALL)], keys);
    // 300 readings about a time constant apart: chance correlation is about 0.08
    expect(Math.abs(correlation(vt, me))).toBeLessThan(0.3);
  });

  it('the same seed repeats the fades, another seed does not', () => {
    const first = stationFades(7, 'VT-01');
    expect(stationFades(7, 'VT-01')).toEqual(first);
    expect(stationFades(8, 'VT-01')).not.toEqual(first);
  });

  it('is zero mean with the P.618 deviation of the dish', () => {
    const fades = fadesOf([dish(createSiteEnvironment({ stationId: 'VT-01' }), SMALL)], [SMALL], 4000)[0];
    // P.618 2.4.1 by hand: 11.7 GHz, 30 deg, 2.4 m at 0.6, Nwet 50
    expect(deviation(fades)).toBeCloseTo(expectedSigmaDb(11.7, 30, 2.4, 0.6, 50), 2);
    expect(Math.abs(mean(fades))).toBeLessThan(0.02);
  });

  it('a noise reading or a second receive in the same step does not disturb the fade', () => {
    const environment = createSiteEnvironment({ stationId: 'VT-01' });
    const [a, b] = [dish(environment, SMALL), dish(environment, SMALL)];
    const before = a.powerDbm();
    b.systemNoise(F);
    expect(b.powerDbm()).toBe(before);
    a.systemNoise(F);
    expect(a.powerDbm()).toBe(before);
  });

  it('the uplink goes through the same air as the downlink', () => {
    const environment = createSiteEnvironment({ stationId: 'VT-01' });
    const antenna = dish(environment, SMALL);
    antenna.powerDbm();
    const downDb = environment.arrivals[0].fadeDb;
    const target = { id: '7', direction: { azDeg: 180, elDeg: EL }, rangeKm: 38_000, dopplerFactor: 1, pointingLossDb: () => 0 };
    const antennaDish = { diameterM: antenna.config.diameter, efficiency: antenna.config.efficiency };
    const up = environment.uplink([carrier() as never], { ...target, antenna: antennaDish })[0].power;
    const clear = createSiteEnvironment().uplink([carrier() as never], target)[0].power;
    expect(clear - up).toBeCloseTo(downDb as number, 9);
  });

  it('without a station id nothing fades and no random number is drawn', () => {
    const stream = vi.spyOn(Rng, 'stream');
    const fades = fadesOf([dish(createSiteEnvironment(), SMALL)], [SMALL], 20)[0];
    expect(fades.every((fade) => fade === 0)).toBe(true);
    expect(stream.mock.calls.filter(([name]) => name.startsWith('path-fading'))).toEqual([]);
    stream.mockRestore();
  });

  it('a clock that starts again, as after a load, does not break the station', () => {
    const antenna = dish(createSiteEnvironment({ stationId: 'VT-01' }), SMALL);
    SimClock.advanceRun(60_000);
    antenna.powerDbm();
    SimClock.reset();
    expect(Number.isFinite(antenna.powerDbm())).toBe(true);
    const frozen = antenna.powerDbm();
    SimClock.advanceRun(1000);
    expect(antenna.powerDbm()).not.toBe(frozen);
  });
});
