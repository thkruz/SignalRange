import { ANTENNA_CONFIG_KEYS } from '@app/equipment/antenna/antenna-config-keys';
import { AntennaCore, type AntennaState } from '@app/equipment/antenna/antenna-core';
import { SignalOrigin } from '@app/signal-origin';
import { gasAttenuationDb } from '@app/simulation/gas-loss';
import { freeSpacePathLossDb } from '@app/simulation/rf-geometry';
import { createSiteEnvironment } from '@app/simulation/site-environment';
import type { RfSignal } from '@app/types';
import type { PathArrival, PathEnvironment } from '@klgs/rf-environment';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: { getInstance: () => ({ satellites: [], groundStations: [], getSatByNoradId: () => undefined }), destroy: () => undefined },
}));

/** Path environment of the adapter, as the antenna uses it. */
type Internals = {
  environment_: PathEnvironment;
  updateRxSignals_: () => void;
  receive_: (arrival: PathArrival) => RfSignal;
};

const F = 11.7e9;

class SiteAntenna extends AntennaCore {
  downlinks: RfSignal[] = [];
  satelliteEl = 30;
  satelliteRangeKm: number | null = 38_000;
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
    const view = {
      az: 180,
      el: this.satelliteEl,
      rangeKm: this.satelliteRangeKm,
      predictedAz: 180,
      predictedEl: 30,
      txSignal: this.downlinks,
      rotation: 0,
      dopplerFactor: 1.00002,
    };
    return this.downlinks.map((signal) => ({ sat: { noradId: 7 }, signal, view })) as unknown as AntennaCore['rxSignals'];
  }
  get internals(): Internals {
    return this as unknown as Internals;
  }
  received(): RfSignal[] {
    this.internals.updateRxSignals_();
    return this.state.rxSignalsIn;
  }
}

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

const dish = (state: Partial<AntennaState> = {}) => {
  const antenna = new SiteAntenna(ANTENNA_CONFIG_KEYS.KU_BAND_2M4_ANTESTAR, { azimuth: 180, elevation: 30, polarization: 0, ...state } as never, 1, 1);
  antenna.downlinks = [carrier()];
  return antenna;
};

describe('createSiteEnvironment', () => {
  it('uses the gas table at the height of the station', () => {
    const { gasLossDb } = createSiteEnvironment({ elevationM: 1900 }).config;
    expect(gasLossDb(F, 10)).toBe(gasAttenuationDb(F, 10, 1.9));
    expect(gasLossDb(F, 10)).not.toBe(gasAttenuationDb(F, 10, 0));
  });

  it('charges rain by polarization: vertical < circular < horizontal at Ku band in heavy rain (oblate drops)', () => {
    const env = createSiteEnvironment();
    env.restore({ rainRateMmH: 50 });
    const at = (tiltDeg: number) => env.pathLoss({ id: 's', kind: 'space', direction: { azDeg: 0, elDeg: 30 }, rangeKm: 38_000, dopplerFactor: 1 }, 12e9, tiltDeg).rainDb;
    expect(at(90)).toBeLessThan(at(45));
    expect(at(45)).toBeLessThan(at(0));
    // P.838-3 at 12 GHz, 50 mm/h, 30 deg: V/H = 0.855
    expect(at(90) / at(0)).toBeCloseTo(0.855, 3);
  });
});

describe('an antenna in its site environment', () => {
  it('charges free space, gas, rain, feed loss and ice once each', () => {
    const antenna = dish({ rainRate_mmh: 20, iceAccumulation_dB: 1.5 });
    const [signal] = antenna.received();
    const [arrival] = antenna.internals.environment_.arrivals;
    expect(arrival.loss.freeSpaceDb).toBeCloseTo(freeSpacePathLossDb(F, 38_000), 12);
    expect(arrival.loss.gasDb).toBe(gasAttenuationDb(F, 30, 0));
    expect(arrival.loss.rainDb).toBeGreaterThan(1);
    expect(arrival.loss.rainDb).toBeCloseTo(antenna.rainAttenuation_dB(F, 30, 0), 12);

    const bare = antenna.internals.receive_({ ...arrival, carrier: carrier() as PathArrival['carrier'] }).power;
    expect(signal.power).toBeCloseTo(bare - arrival.loss.freeSpaceDb - arrival.loss.gasDb - arrival.loss.rainDb, 9);

    const iced = signal.power;
    antenna.state.iceAccumulation_dB = 0;
    expect(antenna.received()[0].power - iced).toBeCloseTo(1.5, 9);
  });

  it('does not shift a carrier the satellite already shifted', () => {
    expect(dish().received()[0].frequency).toBe(F);
  });

  it('gives a surface path no gas and no rain', () => {
    const antenna = dish({ rainRate_mmh: 80 });
    const env = antenna.internals.environment_;
    env.update({
      rainRateMmH: 80,
      sources: [{ id: 'surface:x', kind: 'surface', direction: { azDeg: 180, elDeg: 0 }, rangeKm: 12, dopplerFactor: 1, carriers: [carrier() as PathArrival['carrier']] }],
    });
    expect(env.arrivals[0].loss).toMatchObject({ gasDb: 0, rainDb: 0, totalDb: env.arrivals[0].loss.freeSpaceDb });
  });

  it('receives nothing from a satellite at the horizon or without a range', () => {
    const antenna = dish();
    expect(antenna.received()).toHaveLength(1);
    antenna.satelliteEl = 0;
    expect(antenna.received()).toEqual([]);
    antenna.satelliteEl = 30;
    antenna.satelliteRangeKm = 0;
    expect(antenna.received()).toEqual([]);
  });

  it('gives the noise the same rain as the carrier', () => {
    const antenna = dish();
    const dry = antenna.systemNoise(F).systemK;
    antenna.updateRainRate(25);
    expect(antenna.systemNoise(F).systemK).toBeGreaterThan(dry + 20);
    expect(antenna.rainCnLossDb(F)).toBeGreaterThan(antenna.rainAttenuation_dB(F));
  });
});

describe('antennas that share a site environment', () => {
  const pair = () => {
    const environment = createSiteEnvironment({ elevationM: 400 });
    return [dish(), dish()].map((antenna) => {
      antenna.attachStationLocation(44, -72, 400, undefined, environment);
      return antenna;
    });
  };

  it('use the one object they are given, and their own without one', () => {
    const [a, b] = pair();
    expect(a.internals.environment_).toBe(b.internals.environment_);
    const alone = dish();
    alone.attachStationLocation(44, -72, 400);
    expect(alone.internals.environment_).not.toBe(a.internals.environment_);
    expect(alone.received()).toEqual(a.received());
  });

  it('do not see each other in their results', () => {
    const [a, b] = pair();
    a.updateRainRate(30);
    b.updateRainRate(30);
    const before = [a.received()[0].power, a.systemNoise(F).systemK];
    b.downlinks = [carrier({ signalId: 'other', power: 60 as never })];
    b.received();
    expect([a.received()[0].power, a.systemNoise(F).systemK]).toEqual(before);
  });
});

describe('saves and syncs', () => {
  it('a sync back of the saved state changes nothing', () => {
    const antenna = dish({ rainRate_mmh: 12 });
    const before = antenna.received();
    const noise = antenna.systemNoise(F).systemK;
    const saved = structuredClone({ ...antenna.state });
    for (let i = 0; i < 5; i++) antenna.sync(structuredClone(saved));
    expect(antenna.received()).toEqual(before);
    expect(antenna.systemNoise(F).systemK).toBe(noise);
    expect(antenna.state.rainRate_mmh).toBe(12);
  });

  it('a partial sync without a rain rate keeps the rain', () => {
    const antenna = dish({ rainRate_mmh: 12 });
    const wet = antenna.received()[0].power;
    antenna.sync({ isLoopback: false });
    expect(antenna.received()[0].power).toBe(wet);
  });

  it('a save from before rain was stored loads as dry', () => {
    const antenna = dish();
    const dry = antenna.received()[0].power;
    antenna.sync({ rainRate_mmh: undefined as never });
    expect(antenna.received()[0].power).toBe(dry);
    expect(Number.isFinite(antenna.systemNoise(F).systemK)).toBe(true);
  });

  it('a restored rain rate reaches the path and the noise at once', () => {
    const antenna = dish();
    const dry = [antenna.received()[0].power, antenna.systemNoise(F).systemK];
    antenna.sync({ rainRate_mmh: 40 });
    expect(antenna.received()[0].power).toBeLessThan(dry[0] - 3);
    expect(antenna.systemNoise(F).systemK).toBeGreaterThan(dry[1]);
  });
});
