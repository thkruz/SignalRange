import { hamTechS10Data } from '@app/campaigns/ham-sdr/tech/s10-beyond-the-local-horizon';
import { HfPropagation, type HfStationConfig, hfNoiseFloorDbm } from '@app/ham/ops/hf-propagation';
import { describe, expect, it } from 'vitest';
import { playerEmission } from './helpers';

const VOICE_HZ = 2400;

describe('HF noise floor (ITU-R P.372)', () => {
  // By hand, 2.4 kHz: kT0B = -140.17 dBm. 28.4 MHz: man-made 72.5 - 27.7 log f = 32.24 dB, galactic 52 - 23 log f = 18.57 dB, sum 32.42 dB
  it.each([
    [3.6, 'residential', -83.08],
    [3.6, 'rural', -88.38],
    [28.4, 'residential', -107.75],
    [28.4, 'rural', -112.63],
  ] as const)('%f MHz, %s: %f dBm', (freqMHz, environment, dbm) => {
    expect(hfNoiseFloorDbm(freqMHz, VOICE_HZ, environment)).toBeCloseTo(dbm, 1);
  });

  it('is residential when the station names nothing, falls with frequency and follows the bandwidth', () => {
    expect(hfNoiseFloorDbm(14.2, VOICE_HZ)).toBe(hfNoiseFloorDbm(14.2, VOICE_HZ, 'residential'));
    expect(hfNoiseFloorDbm(3.6, VOICE_HZ)).toBeGreaterThan(hfNoiseFloorDbm(14.2, VOICE_HZ));
    expect(hfNoiseFloorDbm(28.4, VOICE_HZ) - hfNoiseFloorDbm(28.4, VOICE_HZ / 10)).toBeCloseTo(10, 6);
  });

  it('uses the environment of the listening station', () => {
    const st: HfStationConfig = { id: 'dx', callsign: 'W0DXQ', name: 'Ann', grid: 'EM38', position: { xKm: 1500, yKm: 0, heightM: 12 }, freqMHz: 28.4, erpDbm: 46, replyDelayS: 2 };
    const hf = new HfPropagation({ schedule: [], defaultCondition: 'open', stations: [], playerCallsign: 'K0TST' });
    const snr = (noiseEnvironment?: 'residential' | 'rural') =>
      hf.evaluate(playerEmission({ freqHz: 28.4e6, mode: 'USB', bandwidthHz: VOICE_HZ, erpDbm: 40 }), { ...st, noiseEnvironment }, 0).snrDb;
    expect(snr()).toBe(snr('residential'));
    expect(snr('rural') - snr()).toBeCloseTo(4.88, 1);
  });

  it('S10: Sam is at home and does not name another environment', () => {
    expect(hamTechS10Data.settings.hamStation?.hf?.stations.map((s) => s.noiseEnvironment)).toEqual([undefined]);
  });
});
