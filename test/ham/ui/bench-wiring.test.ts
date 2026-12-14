import { createReadyReceiveBench } from '@app/campaigns/ham-sdr/tech/s01-station';
import type { BenchBuildConfig } from '@app/ham/ham-station-config';
import type { PortDef } from '@app/ham/ham-types';
import { portsFor } from '@app/ham/station/station-devices';
import { layoutBench, portKey } from '@app/ham/ui/bench/bench-layout';
import {
  clampToArea,
  findFreeSpot,
  formatCoaxTag,
  formatLength,
  type LinkEnd,
  lengthAtFraction,
  lengthStops,
  nearestTarget,
  orderTargets,
  planLink,
  remapId,
  remapRef,
  rulerFraction,
  SNAP_RADIUS,
  spotInDirection,
  stepLength,
  stepPreset,
  UndoStack,
} from '@app/ham/ui/bench/bench-wiring';

const BUILD: BenchBuildConfig = {
  parts: [],
  limits: { minCoaxM: 0.3, maxCoaxM: 60 },
  coaxTypes: ['rg58', 'rg8x', 'lmr400'],
  lengthPresetsM: [1, 3, 10, 15, 30],
};

const port = (family: PortDef['family'], gender: PortDef['gender'], role: PortDef['role'] = 'rf'): PortDef => ({ id: 'p', label: `${family} ${gender}`, family, gender, role });
const end = (deviceId: string, p: PortDef, extra: Partial<LinkEnd> = {}): LinkEnd => ({ ref: { deviceId, portId: p.id }, port: p, busy: false, cableEnd: false, ...extra });

describe('planLink', () => {
  const sdrIn = end('sdr', port('SMA', 'jack'));
  const antIn = end('ant', port('UHF', 'jack'));
  const coaxPlug = end('coax', port('UHF', 'plug'), { cableEnd: true });

  it('mates a plug straight into a matching jack, with or without a build block', () => {
    expect(planLink(coaxPlug, antIn)).toEqual({ ok: true, via: 'connect', replaces: false, adapters: [] });
    expect(planLink(coaxPlug, antIn, BUILD)).toMatchObject({ ok: true, via: 'connect' });
  });

  it('refuses a busy target on a guided bench and says why', () => {
    const r = planLink(coaxPlug, { ...antIn, busy: true });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toContain('Unplug it first');
  });

  it('lays a cable between two device jacks in build mode, with the adapter the SMA side needs', () => {
    const r = planLink(antIn, sdrIn, BUILD);
    expect(r.ok && r.via).toBe('cable');
    expect(r.ok && r.adapters.length).toBe(1);
    expect(r.ok && r.adapters[0]).toMatch(/SMA/u);
  });

  it('a busy target in build mode is replaced, and the same part is refused', () => {
    expect(planLink(antIn, { ...sdrIn, busy: true }, BUILD)).toMatchObject({ ok: true, replaces: true });
    expect(planLink(antIn, end('ant', port('UHF', 'jack')), BUILD)).toEqual({ ok: false, reason: 'That is the same part.' });
  });

  it('never lays coax to a USB or DC port', () => {
    expect(planLink(antIn, end('laptop', port('USB-A', 'jack', 'usb-host')), BUILD).ok).toBe(false);
  });

  it('a built cable plug that does not fit is re-laid from its other end', () => {
    const plug = end('cable-1', port('UHF', 'plug'), { cableEnd: true, builtOther: { deviceId: 'ant', portId: 'in' } });
    expect(planLink(plug, sdrIn, BUILD)).toMatchObject({ ok: true, via: 'recable' });
    expect(planLink({ ...plug, builtOther: null }, sdrIn, BUILD).ok).toBe(false);
  });
});

describe('drag targets', () => {
  const spots = [
    { key: 'a', x: 0, y: 0 },
    { key: 'b', x: 100, y: 0 },
    { key: 'c', x: 0, y: 100 },
  ];

  it('snaps to the nearest target inside the radius only', () => {
    expect(nearestTarget({ x: 95, y: 5 }, spots)?.key).toBe('b');
    expect(nearestTarget({ x: 50, y: 50 }, spots)).toBeNull();
    expect(nearestTarget({ x: SNAP_RADIUS - 1, y: 0 }, spots)?.key).toBe('a');
  });

  it('orders keyboard targets nearest first', () => {
    expect(orderTargets({ x: 90, y: 10 }, spots).map((s) => s.key)).toEqual(['b', 'a', 'c']);
  });

  it('arrow keys move to the spot in that direction', () => {
    expect(spotInDirection({ x: 0, y: 0 }, spots, 'right')?.key).toBe('b');
    expect(spotInDirection({ x: 0, y: 0 }, spots, 'down')?.key).toBe('c');
    expect(spotInDirection({ x: 0, y: 0 }, spots, 'left')).toBeNull();
  });
});

describe('cable tag', () => {
  it('formats type and length', () => {
    expect(formatLength(3)).toBe('3 m');
    expect(formatLength(2.5)).toBe('2.5 m');
    expect(formatCoaxTag('rg58', 3)).toBe('RG-58, 3 m');
    expect(formatCoaxTag('lmr400', 0.3, true)).toBe('LMR-400, 0.3 m, loose end');
  });

  it('length stops are the limits, every 0.5 m and the presets', () => {
    const stops = lengthStops(BUILD);
    expect(stops[0]).toBe(0.3);
    expect(stops.at(-1)).toBe(60);
    expect(stops).toContain(15);
    expect(stops).toContain(0.5);
    expect(stepLength(3, 1, BUILD)).toBe(3.5);
    expect(stepLength(0.3, -1, BUILD)).toBe(0.3);
    expect(stepLength(60, 1, BUILD)).toBe(60);
  });

  it('PageUp and PageDown jump between presets', () => {
    expect(stepPreset(3, 1, BUILD)).toBe(10);
    expect(stepPreset(12, -1, BUILD)).toBe(10);
    expect(stepPreset(30, 1, BUILD)).toBe(30);
  });

  it('the ruler maps lengths to positions and back', () => {
    expect(rulerFraction(0.3, BUILD)).toBe(0);
    expect(rulerFraction(60, BUILD)).toBe(1);
    for (const m of [1, 3, 10, 15, 30]) expect(lengthAtFraction(rulerFraction(m, BUILD), BUILD)).toBe(m);
  });
});

describe('placement', () => {
  const area = { x: 0, y: 0, w: 500, h: 300 };

  it('clamps a dragged part inside the bench', () => {
    expect(clampToArea({ x: -40, y: 290, w: 100, h: 50 }, area)).toEqual({ x: 0, y: 250 });
  });

  it('finds a spot clear of every part, bottom rows first', () => {
    const boxes = [{ x: 0, y: 200, w: 200, h: 100 }];
    const p = findFreeSpot(boxes, 100, 80, area);
    expect(p.y).toBe(220);
    expect(p.x).toBeGreaterThanOrEqual(224);
  });
});

describe('UndoStack', () => {
  it('pops last in first out and drops the oldest past its depth', () => {
    const u = new UndoStack<number>(3);
    for (const n of [1, 2, 3, 4]) u.push(n);
    expect(u.size).toBe(3);
    expect(u.pop()).toBe(4);
    expect(u.peek()).toBe(3);
    u.clear();
    expect(u.pop()).toBeUndefined();
  });

  it('remaps ids through chains of re-added parts', () => {
    const remap = new Map([
      ['yagi-1', 'yagi-4'],
      ['yagi-4', 'yagi-7'],
    ]);
    expect(remapRef({ deviceId: 'yagi-1', portId: 'in' }, remap)).toEqual({ deviceId: 'yagi-7', portId: 'in' });
    expect(remapId('sdr', remap)).toBe('sdr');
  });
});

describe('layoutBench placement override', () => {
  const bench = createReadyReceiveBench();
  const devices = bench.devices ?? [];
  const portsOf = (id: string) => portsFor(devices.find((d) => d.id === id) as (typeof devices)[number]);

  it('a moved part sits where it was put, with its ports, and the others keep their column places', () => {
    const base = layoutBench(devices, portsOf, bench.connections);
    const ant = base.boxes.get('sdr-ant');
    if (!ant) throw new Error('no antenna box');
    const moved = layoutBench(devices, portsOf, bench.connections, new Map([['sdr-ant', { x: ant.x + 300, y: ant.y + 120 }]]));
    const m = moved.boxes.get('sdr-ant');
    expect(m?.x).toBe(ant.x + 300);
    expect(m?.y).toBe(ant.y + 120);
    expect(moved.boxes.get('laptop')).toEqual(base.boxes.get('laptop'));
    const before = base.ports.get(portKey('sdr-ant', 'in'));
    const after = moved.ports.get(portKey('sdr-ant', 'in'));
    expect(after && before && after.x - before.x).toBeCloseTo(300);
  });
});
