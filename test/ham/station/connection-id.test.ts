import { describe, expect, it } from 'vitest';
import { baseConfig, harness } from '../manager/harness';

const NAMES: [string, string, string, string, string][] = [
  ['sdr', 'usb', 'laptop', 'usb1', 'sdr.usb~laptop.usb1'],
  ['mobile', 'ant', 'dummy', 'in', 'mobile.ant~dummy.in'],
  ['mobile', 'ant', 'mob-coax', 'a', 'mobile.ant~mob-coax.a'],
  ['mob-coax', 'b', 'mob-ant', 'in', 'mob-coax.b~mob-ant.in'],
  ['sdr-adapter', 'b', 'sdr-coax', 'a', 'sdr-coax.a~sdr-adapter.b'],
];

describe('canonical connection ids', () => {
  for (const [da, pa, db, pb, id] of NAMES) {
    it(`${id} from either argument order`, () => {
      for (const [x, y] of [
        [
          { deviceId: da, portId: pa },
          { deviceId: db, portId: pb },
        ],
        [
          { deviceId: db, portId: pb },
          { deviceId: da, portId: pa },
        ],
      ]) {
        const h = harness(baseConfig({ connections: [] }));
        expect(h.actOk({ type: 'connect', a: x, b: y }).data?.connectionId).toBe(id);
      }
    });
  }

  it('the chain rank gives the authored swr and analyzer ids', () => {
    const h = harness(
      baseConfig({
        devices: [
          { id: 'swr', kind: 'swr-meter', label: 'SWR', location: 'bench' },
          { id: 'dummy', kind: 'dummy-load', label: 'Load', location: 'bench', dummyLoad: { ratedW: 100, ratedSeconds: 300 } },
          { id: 'analyzer', kind: 'analyzer', label: 'Analyzer', location: 'bench' },
          { id: 'dipole-coax', kind: 'coax', label: 'Coax', location: 'bench', coax: { type: 'rg58', length: 1, unit: 'm' } },
        ],
        connections: [],
      })
    );
    expect(h.actOk({ type: 'connect', a: { deviceId: 'dummy', portId: 'in' }, b: { deviceId: 'swr', portId: 'ant' } }).data?.connectionId).toBe('swr.ant~dummy.in');
    h.actOk({ type: 'disconnect', connectionId: 'swr.ant~dummy.in' });
    expect(h.actOk({ type: 'connect', a: { deviceId: 'swr', portId: 'ant' }, b: { deviceId: 'dummy', portId: 'in' } }).data?.connectionId).toBe('swr.ant~dummy.in');
    expect(h.actOk({ type: 'connect', a: { deviceId: 'dipole-coax', portId: 'a' }, b: { deviceId: 'analyzer', portId: 'rf' } }).data?.connectionId).toBe(
      'analyzer.rf~dipole-coax.a'
    );
  });
});
