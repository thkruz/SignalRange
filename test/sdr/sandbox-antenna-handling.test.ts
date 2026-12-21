// Handling the sandbox antenna: the rubber duck (whip) and the adjustable dipole on the sandbox shelf.
import { SANDBOX_BUILD } from '@app/campaigns/ham-sdr/sandbox';
import { openBenchAntennas } from '@app/experiments/open-bench-antennas';
import { HamStationManager } from '@app/ham/ham-station-manager';
import { NO_ANTENNA_LEAKAGE_DB, type StationGeometry } from '@app/ham/rf/station-antenna-term';
import { antennaLevels } from '@app/ham/station-antenna-levels';
import { SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { afterEach, describe, expect, it } from 'vitest';
import { harness } from '../ham/manager/harness';

afterEach(() => HamStationManager.destroy());

const ALL: StationGeometry[] = SANDBOX_SCENE.map((s) => ({ id: s.id, frequencyHz: s.frequencyHz, bearing: s.bearing, polarization: s.polarization }));
const bench = () => harness({ ...openBenchAntennas.stationFactory(), build: SANDBOX_BUILD });
type Bench = ReturnType<typeof bench>;

function terms(h: Bench): Record<string, number> {
  h.advance(2);

  return antennaLevels(h.m, 'sdr', ALL, 99_100_000, null).stationTermsDb;
}
const id = (r: { data?: { deviceId?: unknown } }): string => r.data?.deviceId as string;

describe('rubber duck (whip) on the sandbox bench', () => {
  it('receives when it sits on the SMA radio through an SMA to BNC adapter', () => {
    const h = bench();
    const base = terms(h)['fm-99.1'] as number;
    h.actOk({ type: 'disconnect', connectionId: 'sdr-sma' });
    const adapter = id(h.actOk({ type: 'build.add', partId: 'sma-bnc' }));
    const whip = id(h.actOk({ type: 'build.add', partId: 'whip' }));
    h.actOk({ type: 'connect', a: { deviceId: 'sdr', portId: 'ant' }, b: { deviceId: adapter, portId: 'a' } });
    h.actOk({ type: 'connect', a: { deviceId: adapter, portId: 'b' }, b: { deviceId: whip, portId: 'in' } });
    const duck = terms(h)['fm-99.1'] as number;
    expect(duck).toBeGreaterThan(NO_ANTENNA_LEAKAGE_DB + 30);
    // A short whip is a weaker antenna than the quarter-wave vertical, not a disconnected one
    expect(duck).toBeLessThan(base);
  });

  it('is refused on the UHF jumper: the connector does not fit, and the bench says so', () => {
    const h = bench();
    h.actOk({ type: 'disconnect', connectionId: 'sdr-feed' });
    const whip = id(h.actOk({ type: 'build.add', partId: 'whip' }));
    const plain = h.actRefused({ type: 'connect', a: { deviceId: 'sdr-coax', portId: 'b' }, b: { deviceId: whip, portId: 'in' } });
    expect(plain.message).toMatch(/UHF does not fit BNC/u);
    // Nothing is wired, so every station is at the not-connected level: a rule of the connectors, not a path bug
    for (const v of Object.values(terms(h))) expect(v).toBe(NO_ANTENNA_LEAKAGE_DB);
  });
});

describe('adjustable dipole on the sandbox shelf', () => {
  it('is on the shelf, and turning it changes the 99.1 MHz level by more than 10 dB', () => {
    const h = bench();
    expect(SANDBOX_BUILD.parts.some((p) => p.partId === 'dipole')).toBe(true);
    h.actOk({ type: 'disconnect', connectionId: 'sdr-feed' });
    const dipole = id(h.actOk({ type: 'build.add', partId: 'dipole' }));
    h.actOk({ type: 'connect', a: { deviceId: 'sdr-coax', portId: 'b' }, b: { deviceId: dipole, portId: 'in' } });
    const scene = SANDBOX_SCENE.find((s) => s.id === 'fm-99.1');
    const bearing = scene?.bearing.azDeg ?? 0;
    // The aim azimuth is the direction the dipole faces (broadside): strongest toward the station, a deep null 90 degrees round
    h.actOk({ type: 'antenna.adjust', deviceId: dipole, azDeg: bearing % 360 });
    const broadside = terms(h)['fm-99.1'] as number;
    h.actOk({ type: 'antenna.adjust', deviceId: dipole, azDeg: (bearing + 90) % 360 });
    const endOn = terms(h)['fm-99.1'] as number;
    expect(broadside - endOn, `broadside ${broadside} dB, end-on ${endOn} dB`).toBeGreaterThan(10);
  });
});
