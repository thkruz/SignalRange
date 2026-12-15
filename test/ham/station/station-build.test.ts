import { describe, expect, it } from 'vitest';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { bareBench } from './build-fixture';

const SDR_ANT = { deviceId: 'sdr', portId: 'ant' };

/** No antenna on the path reads as the -200 dBm floor */
function rssi(m: HamStationManager): number | undefined {
  const v = m.liveReception('sdr').find((r) => r.emitterId === 'training')?.rssiDbm;

  return v !== undefined && v > -190 ? v : undefined;
}

function wired() {
  const { h } = bareBench();
  const add = h.actOk({ type: 'build.add', partId: 'vertical' });
  const ant = add.data?.deviceId as string;
  const cable = h.actOk({ type: 'build.cable', a: SDR_ANT, b: { deviceId: ant, portId: 'in' } });
  h.advance(2);

  return { h, ant, cable };
}

describe('station build actions', () => {
  it('add antenna plus cable gives a receive path; removing the cable drops it', () => {
    const { h, cable } = wired();
    expect(rssi(h.m)).toBeDefined();
    h.actOk({ type: 'build.remove', deviceId: cable.data?.coaxId as string });
    h.advance(2);
    expect(rssi(h.m)).toBeUndefined();
    expect(h.m.connections().map((c) => c.id)).toEqual(['sdr.usb~laptop.usb1']);
  });

  it('inserts the SMA to UHF adapter and removes it with the cable', () => {
    const { h, cable } = wired();
    expect(cable.data?.adapterIds).toHaveLength(1);
    const adapterId = String((cable.data?.adapterIds as string[] | undefined)?.[0]);
    expect(h.m.device(adapterId)?.kind).toBe('adapter');
    h.actOk({ type: 'build.remove', deviceId: cable.data?.coaxId as string });
    expect(h.m.device(adapterId)).toBeUndefined();
  });

  it('events are emitted', () => {
    const { h, ant, cable } = wired();
    expect(h.m.events(`build.add:${ant}`)).toHaveLength(1);
    h.actOk({ type: 'coax.set', deviceId: cable.data?.coaxId as string, lengthM: 20 });
    expect(h.m.events(`coax.set:${cable.data?.coaxId}`)).toHaveLength(1);
    h.actOk({ type: 'build.remove', deviceId: ant });
    expect(h.m.events(`build.remove:${ant}`)).toHaveLength(1);
  });

  it('a cable with a dangling end reads as no antenna', () => {
    const { h, ant, cable } = wired();
    const antConn = h.m.connections().find((c) => c.a.deviceId === ant || c.b.deviceId === ant);
    h.actOk({ type: 'disconnect', connectionId: antConn?.id as string });
    h.advance(2);
    expect(h.m.device(cable.data?.coaxId as string)).toBeDefined();
    expect(rssi(h.m)).toBeUndefined();
  });

  it('refuses everything without a build block', () => {
    const { h } = bareBench(null);
    for (const a of [
      { type: 'build.add', partId: 'vertical' },
      { type: 'build.remove', deviceId: 'sdr' },
      { type: 'build.cable', a: SDR_ANT, b: { deviceId: 'laptop', portId: 'audio' } },
      { type: 'coax.set', deviceId: 'x', lengthM: 3 },
    ] as const) {
      expect(h.actRefused(a).refusal).toBe('not-allowed');
    }
  });

  it('refuses locked devices, part counts, limits and busy ports', () => {
    const { h } = bareBench();
    expect(h.actRefused({ type: 'build.remove', deviceId: 'laptop' }).refusal).toBe('locked');
    expect(h.actRefused({ type: 'build.remove', deviceId: 'sdr' }).refusal).toBe('last-receiver');
    expect(h.actRefused({ type: 'build.add', partId: 'nope' }).refusal).toBe('unknown-part');
    const ant = h.actOk({ type: 'build.add', partId: 'vertical' }).data?.deviceId as string;
    expect(h.actRefused({ type: 'build.add', partId: 'vertical' }).refusal).toBe('part-limit');
    expect(h.actRefused({ type: 'build.cable', a: SDR_ANT, b: { deviceId: ant, portId: 'in' }, coax: { lengthM: 500 } }).refusal).toBe('bad-length');
    expect(h.actRefused({ type: 'build.cable', a: SDR_ANT, b: { deviceId: ant, portId: 'in' }, coax: { type: 'rg8x' } }).refusal).toBe('bad-coax-type');
    expect(h.actRefused({ type: 'build.cable', a: { deviceId: 'sdr', portId: 'usb' }, b: { deviceId: ant, portId: 'in' } }).refusal).toBe('port-busy');
    expect(h.actRefused({ type: 'build.cable', a: { deviceId: 'laptop', portId: 'usb2' }, b: { deviceId: ant, portId: 'in' } }).refusal).toBe('mismatch');
    h.actOk({ type: 'build.cable', a: SDR_ANT, b: { deviceId: ant, portId: 'in' } });
    expect(h.actRefused({ type: 'build.cable', a: SDR_ANT, b: { deviceId: ant, portId: 'in' } }).refusal).toBe('port-busy');
    h.actOk({ type: 'build.add', partId: 'dummy' });
    h.actOk({ type: 'build.add', partId: 'dummy' });
    expect(h.actRefused({ type: 'build.add', partId: 'dummy' }).refusal).toBe('part-limit');
  });

  it('enforces maxDevices', () => {
    const { h } = bareBench({ ...bareBench().cfg.build!, limits: { maxDevices: 2 } });
    h.actOk({ type: 'build.add', partId: 'vertical' });
    h.actOk({ type: 'build.add', partId: 'dummy' });
    expect(h.actRefused({ type: 'build.add', partId: 'dummy' }).refusal).toBe('device-limit');
  });

  it('autoAdapter off refuses a cable that needs an adapter, offer asks first', () => {
    const base = bareBench().cfg.build!;
    const off = bareBench({ ...base, autoAdapter: 'off' }).h;
    const a1 = off.actOk({ type: 'build.add', partId: 'vertical' }).data?.deviceId as string;
    expect(off.actRefused({ type: 'build.cable', a: SDR_ANT, b: { deviceId: a1, portId: 'in' } }).refusal).toBe('adapters-off');
    const offer = bareBench({ ...base, autoAdapter: 'offer' }).h;
    const a2 = offer.actOk({ type: 'build.add', partId: 'vertical' }).data?.deviceId as string;
    const r = offer.actRefused({ type: 'build.cable', a: SDR_ANT, b: { deviceId: a2, portId: 'in' } });
    expect(r.refusal).toBe('adapter-needed');
    expect(offer.m.devices().filter((d) => d.kind === 'coax')).toHaveLength(0);
    offer.actOk({ type: 'build.cable', a: SDR_ANT, b: { deviceId: a2, portId: 'in' }, withAdapters: true });
  });

  it('snapshot and restore keep added parts, ports and wiring; a fresh manager does not have them', () => {
    const { h, ant, cable } = wired();
    const snap = h.m.getState();
    const { h: h2 } = bareBench();
    expect(h2.m.restoreState(snap)).toBe(true);
    h2.advance(2);
    expect(h2.m.device(ant)?.kind).toBe('antenna');
    expect(h2.m.ports(ant).map((p) => p.id)).toEqual(['in']);
    expect(h2.m.ports(cable.data?.coaxId as string)).toHaveLength(2);
    expect(rssi(h2.m)).toBeDefined();
    h2.actOk({ type: 'build.remove', deviceId: ant });
    const { h: fresh } = bareBench();
    expect(fresh.m.device(ant)).toBeUndefined();
    expect(
      fresh.m
        .devices()
        .map((d) => d.id)
        .sort()
    ).toEqual(['laptop', 'sdr']);
  });

  it('restoring a snapshot without added parts drops ports of parts built since', () => {
    const { h } = bareBench();
    const before = h.m.getState();
    const ant = h.actOk({ type: 'build.add', partId: 'vertical' }).data?.deviceId as string;
    expect(h.m.ports(ant)).toHaveLength(1);
    h.m.restoreState(before);
    expect(h.m.ports(ant)).toHaveLength(0);
  });

  it('coax.set to a longer length lowers the receive level', () => {
    const { h, cable } = wired();
    const id = cable.data?.coaxId as string;
    h.actOk({ type: 'coax.set', deviceId: id, lengthM: 3 });
    h.advance(2);
    const short = rssi(h.m) as number;
    h.actOk({ type: 'coax.set', deviceId: id, lengthM: 60 });
    h.advance(2);
    expect(rssi(h.m) as number).toBeLessThan(short - 3);
    h.actOk({ type: 'coax.set', deviceId: id, coaxType: 'lmr400' });
    h.advance(2);
    expect(rssi(h.m) as number).toBeGreaterThan(short - 3 - 20);
    expect(h.actRefused({ type: 'coax.set', deviceId: 'sdr', lengthM: 3 }).refusal).toBe('not-coax');
  });
});
