import { createReadyReceiveBench } from '@app/campaigns/ham-sdr/tech/s01-station';
import type { BenchBuildConfig } from '@app/ham/ham-station-config';
import type { PortDef } from '@app/ham/ham-types';
import { portsFor } from '@app/ham/station/station-devices';
import { layoutBench, portKey } from '@app/ham/ui/bench/bench-layout';
import {
  builtCables,
  collapseLinks,
  connectorName,
  groupOf,
  type LinkEnd,
  MATE_SNAP_RADIUS,
  type MateCandidate,
  mateHint,
  mateSnap,
  nearestFreeSpot,
  PULL_FREE,
  planWire,
  pulledFree,
  rootOf,
} from '@app/ham/ui/bench/bench-wiring';
import { describe, expect, it } from 'vitest';

const BUILD: BenchBuildConfig = { parts: [], coaxTypes: ['rg58'], lengthPresetsM: [3, 1, 10], autoAdapter: 'auto' };
const port = (family: PortDef['family'], gender: PortDef['gender'], role: PortDef['role'] = 'rf'): PortDef => ({ id: 'p', label: `${family} ${gender}`, family, gender, role });
const end = (deviceId: string, p: PortDef, extra: Partial<LinkEnd> = {}): LinkEnd => ({ ref: { deviceId, portId: p.id }, port: p, busy: false, cableEnd: false, ...extra });

describe('planWire: "plugs straight in"', () => {
  const usbPlug = end('sdr', port('USB-A', 'plug', 'usb-device'));
  const usbJack = end('laptop', port('USB-A', 'jack', 'usb-host'));
  const smaJack = end('sdr', port('SMA', 'jack'));
  const smaPlug = end('sdr-adapter', port('SMA', 'plug'));
  const antJack = end('ant', port('UHF', 'jack'));
  const adapterUhf = end('sdr-adapter', port('UHF', 'jack'));
  const coaxPlug = end('coax', port('UHF', 'plug'), { cableEnd: true });

  it('a wire between two parts that mate directly is refused as a mating, on guided and build benches', () => {
    for (const build of [undefined, BUILD]) {
      expect(planWire(usbPlug, usbJack, build)).toMatchObject({ ok: false, mate: true });
      expect(planWire(smaJack, smaPlug, build)).toMatchObject({ ok: false, mate: true });
    }
  });

  it('a cable plug still plugs straight in', () => {
    expect(planWire(coaxPlug, antJack)).toMatchObject({ ok: true, via: 'connect' });
    expect(planWire(antJack, coaxPlug, BUILD)).toMatchObject({ ok: true, via: 'connect' });
  });

  it('two RF jacks get a cable on a build bench and nothing on a guided one', () => {
    expect(planWire(antJack, adapterUhf, BUILD)).toMatchObject({ ok: true, via: 'cable', adapters: [] });
    expect(planWire(antJack, adapterUhf).ok).toBe(false);
    expect(planWire(antJack, smaJack, BUILD)).toMatchObject({ ok: true, via: 'cable' });
  });

  it('the hint names the smaller part as the one to move', () => {
    expect(mateHint({ label: 'USB SDR', area: 100 }, { label: 'laptop', area: 900 })).toBe('That plugs straight in. Drag the USB SDR to the laptop.');
    expect(mateHint({ label: 'laptop', area: 900 }, { label: 'USB SDR', area: 100 })).toBe('That plugs straight in. Drag the USB SDR to the laptop.');
  });
});

describe('connector names', () => {
  it('reads family and gender, with the UHF trade names', () => {
    expect(connectorName({ family: 'SMA', gender: 'jack' })).toBe('SMA jack');
    expect(connectorName({ family: 'USB-A', gender: 'plug' })).toBe('USB-A plug');
    expect(connectorName({ family: 'UHF', gender: 'jack' })).toBe('UHF jack (SO-239)');
    expect(connectorName({ family: 'UHF', gender: 'plug' })).toBe('UHF plug (PL-259)');
    expect(connectorName({ family: 'POWERPOLE', gender: 'genderless' })).toBe('Powerpole connector');
  });
});

describe('snap and pull', () => {
  const cand = (key: string, ownAt: { x: number; y: number }, targetAt: { x: number; y: number }): MateCandidate => ({
    own: { deviceId: 'sdr', portId: key },
    target: { deviceId: 'laptop', portId: key },
    ownAt,
    targetAt,
  });

  it('snaps to the closest pair in range and to nothing out of range', () => {
    const near = cand('usb1', { x: 0, y: 0 }, { x: 10, y: 0 });
    const nearer = cand('usb2', { x: 0, y: 0 }, { x: 0, y: 5 });
    expect(mateSnap([near, nearer])).toBe(nearer);
    expect(mateSnap([cand('far', { x: 0, y: 0 }, { x: MATE_SNAP_RADIUS + 1, y: 0 })])).toBeNull();
    expect(mateSnap([])).toBeNull();
  });

  it('a seated part comes off only past the pull distance', () => {
    expect(pulledFree({ x: 0, y: 0 }, { x: PULL_FREE, y: 0 })).toBe(false);
    expect(pulledFree({ x: 0, y: 0 }, { x: PULL_FREE, y: 1 })).toBe(true);
  });

  it('groups follow the seating: the laptop carries the dongle and the adapter on it', () => {
    const parent = new Map([
      ['sdr', { parentId: 'laptop' }],
      ['sdr-adapter', { parentId: 'sdr' }],
    ]);
    expect([...groupOf('laptop', parent)].sort()).toEqual(['laptop', 'sdr', 'sdr-adapter']);
    expect([...groupOf('sdr', parent)].sort()).toEqual(['sdr', 'sdr-adapter']);
    expect([...groupOf('sdr-adapter', parent)]).toEqual(['sdr-adapter']);
    expect(rootOf('sdr-adapter', parent)).toBe('laptop');
  });

  it('a dropped part that lands on another is nudged to the nearest clear spot', () => {
    const area = { x: 0, y: 0, w: 1000, h: 600 };
    const other = { x: 100, y: 100, w: 200, h: 100 };
    expect(nearestFreeSpot([other], { x: 600, y: 100, w: 50, h: 50 }, area)).toEqual({ x: 600, y: 100 });
    const spot = nearestFreeSpot([other], { x: 150, y: 120, w: 50, h: 50 }, area);
    const clear = spot.x + 50 + 12 <= other.x || spot.x >= other.x + other.w + 12 || spot.y + 50 + 12 <= other.y || spot.y >= other.y + other.h + 12;
    expect(clear).toBe(true);
    expect(Math.hypot(spot.x - 150, spot.y - 120)).toBeLessThan(120);
  });
});

describe('the receive bench as matings and cables', () => {
  const bench = createReadyReceiveBench();
  const portsOf = (id: string): readonly PortDef[] => {
    const d = bench.devices.find((x) => x.id === id);

    return d ? portsFor(d) : [];
  };
  const hidden = new Set(['sdr-coax']);
  const boxes = bench.devices.filter((d) => !hidden.has(d.id));

  it('a path through the jumper collapses to antenna to adapter', () => {
    const links = collapseLinks(
      bench.connections.map((c) => ({ id: c.id ?? '', a: c.a, b: c.b })),
      hidden
    );
    expect(links.some((l) => [l.a.deviceId, l.b.deviceId].sort().join() === 'sdr-adapter,sdr-ant')).toBe(true);
    expect(links.some((l) => l.a.deviceId === 'sdr-coax' || l.b.deviceId === 'sdr-coax')).toBe(false);
  });

  it('the dongle sits on the laptop USB port and the adapter on the dongle SMA, wherever the laptop is put', () => {
    for (const laptop of [undefined, { x: 900, y: 500 }]) {
      const overrides = new Map(laptop ? [['laptop', laptop]] : []);
      const live = bench.connections.map((c) => ({ id: c.id ?? `${c.a.deviceId}.${c.a.portId}~${c.b.deviceId}.${c.b.portId}`, a: c.a, b: c.b }));
      const l = layoutBench(boxes, portsOf, collapseLinks(live, hidden), overrides, live);
      expect(l.parent.get('sdr')?.parentId).toBe('laptop');
      expect(l.parent.get('sdr-adapter')?.parentId).toBe('sdr');
      expect(l.parent.has('laptop')).toBe(false);
      const usb = l.ports.get(portKey('sdr', 'usb'));
      const host = l.ports.get(portKey('laptop', 'usb1'));
      expect(usb && host && Math.hypot(usb.x - host.x, usb.y - host.y)).toBeLessThan(0.01);
      const sma = l.ports.get(portKey('sdr', 'ant'));
      const adp = l.ports.get(portKey('sdr-adapter', 'a'));
      expect(sma && adp && Math.hypot(sma.x - adp.x, sma.y - adp.y)).toBeLessThan(0.01);
    }
  });

  it('an unplugged dongle stays where it was put, and the adapter still rides on it', () => {
    const live = bench.connections.filter((c) => !(c.a.deviceId === 'sdr' && c.a.portId === 'usb') && !(c.b.deviceId === 'sdr' && c.b.portId === 'usb'));
    const at = { x: 400, y: 700 };
    const l = layoutBench(boxes, portsOf, [], new Map([['sdr', at]]), live);
    expect(l.parent.has('sdr')).toBe(false);
    expect(l.boxes.get('sdr')).toMatchObject(at);
    expect(l.parent.get('sdr-adapter')?.parentId).toBe('sdr');
  });

  it('the authored jumper is drawn as a cable, marked authored', () => {
    const conns = bench.connections.map((c) => ({ id: c.id ?? '', a: c.a, b: c.b }));
    const views = builtCables(
      [],
      conns,
      () => ({ type: 'rg58', lengthFt: 9.84 }),
      (id) => id,
      ['sdr-coax']
    );
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ coaxId: 'sdr-coax', authored: true });
    expect(views[0].ends.map((e) => e.mate?.deviceId).sort()).toEqual(['sdr-adapter', 'sdr-ant']);
  });
});
