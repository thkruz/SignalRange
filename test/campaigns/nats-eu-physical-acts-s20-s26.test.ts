import { describe, expect, it } from 'vitest';
import { natsEuScenario20Data } from '../../src/campaigns/nats-eu/scenario20';
import { natsEuScenario26Data } from '../../src/campaigns/nats-eu/scenario26';
import { needsRoom } from '../../src/site3d/station/room-controls';
import { unitReadout } from '../../src/site3d/station/unit-readout';

const step = (data: typeof natsEuScenario20Data, id: string) => data.objectives!.find((o) => o.id === id)!;
const rows = (data: typeof natsEuScenario20Data, id: string) => step(data, id).conditions.map((c) => [c.type, c.params?.part ?? null]);
const correct = (data: typeof natsEuScenario20Data, id: string) => {
  const { options, correctIndex } = step(data, id).conditions.find((c) => c.type === 'status-check')!.params!;

  return options![correctIndex!];
};

describe('NATS EU S20 and S26, the steps at the rack', () => {
  it('S20 reads GPSDO A between the Shetland cross-check and the call', () => {
    const look = step(natsEuScenario20Data, 'look-at-the-unit');

    expect(look.prerequisiteObjectiveIds).toEqual(['cross-check-sh02']);
    expect(step(natsEuScenario20Data, 'call-the-lie').prerequisiteObjectiveIds).toEqual(['look-at-the-unit']);
    expect(look).toMatchObject({ groundStation: 'GW-01', points: 10, timeLimitSeconds: 180, nice: ['T0431', 'K0741'] });
    expect(rows(natsEuScenario20Data, 'look-at-the-unit')).toEqual([
      ['unit-read', 'gpsdo.A'],
      ['status-check', null],
    ]);
    expect(correct(natsEuScenario20Data, 'look-at-the-unit')).toBe('Locked and stable, no alarm, and the right time to the second');
    expect(needsRoom(natsEuScenario20Data.objectives!)).toBe(true);
  });

  it('a captured GPSDO still reads as healthy on its front', () => {
    const clockMs = Date.parse('2027-04-19T05:14:30Z');

    expect(unitReadout('gpsdo.A', { isPowered: true, isLocked: true, gnssSignalPresent: true, isInHoldover: false } as never, clockMs)).toEqual([
      'Clock 05:14:30',
      'Locked lamp lit',
      'Antenna lamp lit, alarm lamp off',
      'Holdover lamp off',
    ]);
  });

  it('S26 reads TX modem 1 after the restore, and the drill still totals 100', () => {
    expect(rows(natsEuScenario26Data, 'restore-the-baseline')).toEqual([
      ['rx-modem-frequency-set', null],
      ['unit-read', 'tx-modem.1'],
      ['status-check', null],
    ]);
    expect(correct(natsEuScenario26Data, 'restore-the-baseline')).toBe('1405 MHz, as on the sheet');
    expect(natsEuScenario26Data.objectives!.reduce((sum, o) => sum + o.points, 0)).toBe(100);
    expect(needsRoom(natsEuScenario26Data.objectives!)).toBe(true);
  });

  it('the frequency S26 asks about is what the transmitter is set to', () => {
    const modem = natsEuScenario26Data.settings.groundStations[0].transmitters![0].modems.find((m) => m.modem_number === 1)!;

    expect(unitReadout('tx-modem.1', { ...modem, isPowered: true } as never, 0)[0]).toBe('TX frequency 1405.0000 MHz');
  });
});
