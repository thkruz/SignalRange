import { createFrontlineSettings } from '@app/campaigns/frontline/scenario-support';
import { hourOfClock, LOOKS } from '@app/campaigns/frontline/site3d/hour';
import { siteStateOf } from '@app/campaigns/frontline/site3d/site3d-state';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, describe, expect, it } from 'vitest';

const clock = (time: string): number => Date.parse(`2027-06-20T${time}:00Z`);

describe('hourOfClock', () => {
  it.each([
    ['19:59', 'evening'],
    ['20:00', 'night'],
    ['02:59', 'night'],
    ['03:00', 'morning'],
    ['06:59', 'morning'],
    ['07:00', 'day'],
    ['15:59', 'day'],
    ['16:00', 'evening'],
  ])('reads %s UTC as %s', (time, hour) => {
    expect(hourOfClock(clock(time))).toBe(hour);
  });

  it('gives every Frontline mission the hour that its picture shows', () => {
    const hours = Array.from({ length: 16 }, (_, i) => {
      const { scenarioStartDate, scenarioStartWallTime } = createFrontlineSettings(i + 1);
      return hourOfClock(Date.parse(`${scenarioStartDate}T${scenarioStartWallTime}Z`));
    });
    expect(hours).toEqual([
      ...['morning', 'morning', 'day', 'day', 'day', 'evening', 'night', 'day'],
      ...['morning', 'evening', 'day', 'day', 'morning', 'evening', 'night', 'day'],
    ]);
  });
});

describe('the hour the site is given', () => {
  afterEach(() => SimClock.reset());

  it('is the start of the mission, and stays when the mission runs on into the night', () => {
    SimClock.startScenario(clock('17:30'));
    SimClock.skip(4 * 3_600_000);
    const plant = {
      getWeather: () => 'clear',
      getTargetTraits: () => ({}),
      getConnectorState: () => undefined,
      getConnectorIds: () => [],
      getCableState: () => undefined,
      getPartState: () => undefined,
      isFaultActive: () => false,
      getPowerReadings: () => ({ socWh: {}, capacityWh: {}, chargeW: 0, totalDrawW: 0 }),
    } as unknown as Parameters<typeof siteStateOf>[0];
    expect(siteStateOf(plant).hour).toBe('evening');
  });
});

describe('the looks', () => {
  it('leaves the day exactly as it was drawn before there were hours', () => {
    const { elevation, ...day } = LOOKS.day;
    expect(elevation).toBeUndefined();
    expect(day).toMatchObject({ sun: [1, 1, 1], sky: 1, outdoors: [1, 1, 1], indoors: [1, 1, 1], trees: [1, 1, 1], gray: 0, stars: 0, eyes: 0, lamp: 0 });
  });
});
