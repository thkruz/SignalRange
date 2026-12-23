/**
 * Satellites are module singletons that outlive a scenario: `resetRunState`
 * makes the next run start on the bird as built, whatever was flown before.
 */

import { Satellite } from '@app/equipment/satellite/satellite';
import type { Hertz } from '@app/types';
import type { Degrees } from 'ootk';
import { vi } from 'vitest';

let nowMs = 0;

vi.mock('@app/simulation/sim-time', () => ({
  getSimulatedNowMs: () => nowMs,
  getSimulatedNow: () => new Date(nowMs),
}));

/** A figure-8 bird without an authored period: its position advances from the last update */
const drifting = (): Satellite =>
  new Satellite('DRIFT', 2, [], [], {
    az: 190 as Degrees,
    el: 32 as Degrees,
    frequencyOffset: 2.225e9 as Hertz,
    ephemerisErrorAz: 0.2 as Degrees,
    orbitType: 'geosynchronous',
    geosyncConfig: { minAz: 187 as Degrees, maxAz: 193 as Degrees, minEl: 29 as Degrees, maxEl: 35 as Degrees },
  });

const fly = (sat: Satellite, startMs: number) => {
  nowMs = startMs;
  sat.update();
  nowMs += 60_000;
  sat.update();

  return { az: sat.az, el: sat.el };
};

describe('Satellite.resetRunState', () => {
  const first = Date.UTC(2026, 1, 14, 2, 15);
  const second = Date.UTC(2026, 1, 3, 9, 30);

  it('puts a drifting bird where a fresh load would, after an earlier run', () => {
    const fresh = fly(drifting(), second);
    const used = drifting();
    fly(used, first);
    expect(fly(used, second)).not.toEqual(fresh);

    used.resetRunState();

    expect(used).toMatchObject({ az: 190, el: 32 });
    expect(fly(used, second)).toEqual(fresh);
  });

  it('drops what the last run left: health, ephemeris error, uplinks and downlinks', () => {
    const sat = drifting();
    const built = sat.txSignal;
    sat.health = 0.6;
    sat.setEphemerisError(1 as Degrees, 1 as Degrees);
    sat.rxSignal = [{ signalId: 'left-over' } as never];
    sat.txSignal = [{ signalId: 'relayed-left-over' } as never];
    sat.externalSignal.push({ signalId: 'interferer-left-over' } as never);

    sat.resetRunState();

    expect(sat).toMatchObject({ health: 1, ephemerisErrorAz: 0.2, ephemerisErrorEl: 0, rxSignal: [], externalSignal: [] });
    expect(sat.txSignal).toEqual(built);
  });
});
