/** The upconverters and the loop translator in Vermont's rack show their state (dark until 2026-12-24) */
import { BEHAVIORS } from '@app/cctv/indoor/behaviors';
import { liveStates } from '@app/cctv/indoor/live-states';
import { describe, expect, it } from 'vitest';

const NAMES = ['power', 'lock', 'mute', 'alarm'];
const lamps = (state: object) => BEHAVIORS['rack-buc'].lamps!({ ...BEHAVIORS['rack-buc'].defaults, ...state }, NAMES);
const frontEnd = (buc: object) => ({
  state: { hpa: { isPowered: true }, gpsdo: {}, agc: {}, buc: { isPowered: true, isMuted: false, isExtRefLocked: true, gain: 23, outputPower: 16.04, ...buc } },
  hpaModule: { state: {}, operatingState: 'transmit', warmupRemainingMs: 0 },
});
const statesFor = (buc: object) => liveStates({ antennas: [], rfFrontEnds: [frontEnd(buc)], transmitters: [], receivers: [] } as unknown as Parameters<typeof liveStates>[0]);

describe('upconverter in the rack', () => {
  it('lights power and lock while it works', () => {
    expect(lamps({})).toEqual({ power: 'green', lock: 'green', mute: false, alarm: false });
  });
  it('shows mute, a lost reference and too much heat', () => {
    expect(lamps({ isMuted: true })).toMatchObject({ mute: 'amber', alarm: false });
    expect(lamps({ isExtRefLocked: false })).toMatchObject({ lock: 'red', alarm: 'red' });
    expect(lamps({ temperature: 70 })).toMatchObject({ alarm: false });
    expect(lamps({ temperature: 71 })).toMatchObject({ alarm: 'red' });
  });
  it('is dark without power', () => {
    expect(lamps({ isPowered: false })).toEqual({});
  });
  it('gets the state of the simulated unit, and the spare stays off', () => {
    const states = statesFor({ temperature: 62.3 });
    expect(states['rack-buc.A']).toEqual({ isPowered: true, isMuted: false, isExtRefLocked: true, temperature: 62, gain: 23, outputPower: 16 });
    expect(states['rack-buc.B']).toEqual({ isPowered: false });
  });
  it('does not change for a drift too small to print', () => {
    expect(statesFor({ temperature: 62.3 })['rack-buc.A']).toEqual(statesFor({ temperature: 62.4 })['rack-buc.A']);
  });
});

describe('loop translator', () => {
  it('has power, and the test loop is off', () => {
    const { lamps: of, defaults } = BEHAVIORS['loop-translator'];
    expect(of!(defaults, [])).toEqual({ power: 'green', lock: 'green', on: false });
  });
});
