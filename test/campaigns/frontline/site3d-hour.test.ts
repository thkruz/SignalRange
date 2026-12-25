import { createFrontlineSettings } from '@app/campaigns/frontline/scenario-support';
import { hourOfClock, LOOKS } from '@app/campaigns/frontline/site3d/hour';
import { siteStateOf } from '@app/campaigns/frontline/site3d/site3d-state';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, describe, expect, it } from 'vitest';

const clock = (time: string): number => Date.parse(`2027-06-20T${time}:00Z`);

describe('hourOfClock', () => {
  it.each([
    ['00:00', 'night'],
    ['04:59', 'night'],
    ['05:00', 'morning'],
    ['08:59', 'morning'],
    ['09:00', 'day'],
    ['17:59', 'day'],
    ['18:00', 'evening'],
    ['20:59', 'evening'],
    ['21:00', 'night'],
  ])('reads %s as %s', (time, hour) => {
    expect(hourOfClock(clock(time))).toBe(hour);
  });

  it('reads every Frontline mission as day, from its own start clock', () => {
    for (let n = 1; n <= 16; n++) {
      const { scenarioStartDate, scenarioStartWallTime } = createFrontlineSettings(n);
      expect(hourOfClock(Date.parse(`${scenarioStartDate}T${scenarioStartWallTime}Z`))).toBe('day');
    }
  });
});

describe('the hour the site is given', () => {
  afterEach(() => SimClock.reset());

  it('is the start of the mission, and stays when the mission runs on into the night', () => {
    SimClock.startScenario(clock('19:30'));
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
