import { createReadyReceiveBench } from '@app/campaigns/ham-sdr/tech/s01-station';
import { portsFor } from '@app/ham/station/station-devices';
import { artRect, EQUIPMENT_ART } from '@app/ham/ui/bench/bench-art';
import { layoutBench, portKey } from '@app/ham/ui/bench/bench-layout';
import { deviceShape } from '@app/ham/ui/bench/bench-shapes';
import { describe, expect, it } from 'vitest';

const bench = createReadyReceiveBench();
const devices = bench.devices ?? [];
const connections = bench.connections ?? [];
const portsOf = (id: string) => portsFor(devices.find((d) => d.id === id) as (typeof devices)[number]);
const layout = layoutBench(devices, portsOf, connections);
const spot = (deviceId: string, portId: string) => {
  const s = layout.ports.get(portKey(deviceId, portId));
  if (!s) throw new Error(`no port spot for ${deviceId}.${portId}`);

  return s;
};

/** Which half of the picture a region's centre is in */
const artHalf = (region: string): 'left' | 'right' => {
  const g = EQUIPMENT_ART.sdr.regions[region];

  return g.x + g.w / 2 < 0.5 ? 'left' : 'right';
};

describe('bench layout and painted art agree on which end is which', () => {
  it('the SDR RF jack is on the left of the layout box and of the art; the USB plug on the right of both', () => {
    expect(spot('sdr', 'ant').side).toBe('left');
    expect(spot('sdr', 'usb').side).toBe('right');
    expect(artHalf('sma')).toBe('left');
    expect(artHalf('usb')).toBe('right');
  });

  it('the SDR port anchors sit on the same edges as the matching art regions', () => {
    const box = layout.boxes.get('sdr');
    expect(box).toBeDefined();
    if (!box) return;
    const centre = box.x + box.w / 2;
    expect(spot('sdr', 'ant').x).toBeLessThan(centre);
    expect(spot('sdr', 'usb').x).toBeGreaterThan(centre);
  });

  it('the SDR picture already has SMA left and USB right, so it is drawn unmirrored', () => {
    expect(EQUIPMENT_ART.sdr.mirror).toBeUndefined();
    expect(layout.boxes.get('sdr')?.mirrored).toBe(false);
    expect(EQUIPMENT_ART.sdr.connectors?.sma.side).toBe('left');
    expect(EQUIPMENT_ART.sdr.connectors?.usb.side).toBe('right');
  });

  it('every port of a pictured device sits on its painted connector (cables meet the drawn jack, not the box edge)', () => {
    const pictured = [
      ['sdr', 'ant', 'sma'],
      ['sdr', 'usb', 'usb'],
      ['sdr-adapter', 'a', 'sma'],
      ['sdr-adapter', 'b', 'uhf'],
      ['sdr-ant', 'in', 'so239'],
    ] as const;
    for (const [dev, port, conn] of pictured) {
      const box = layout.boxes.get(dev);
      if (!box?.art) throw new Error(`${dev} is not drawn as a picture`);
      const art = EQUIPMENT_ART[box.art];
      const c = art.connectors?.[conn];
      if (!c) throw new Error(`${box.art} has no ${conn}`);
      const rect = artRect(box, art);
      const fx = box.mirrored ? 1 - c.x : c.x;
      expect(spot(dev, port).x, `${dev}.${port}`).toBeCloseTo(rect.x + fx * rect.w, 6);
      expect(spot(dev, port).y, `${dev}.${port}`).toBeCloseTo(rect.y + c.y * rect.h, 6);
    }
  });

  it('the pictured adapter screws straight onto the SDR jack: its SMA plug sits on the SDR SMA port, no cable between', () => {
    expect(spot('sdr-adapter', 'a').x).toBeCloseTo(spot('sdr', 'ant').x, 6);
    expect(spot('sdr-adapter', 'a').y).toBeCloseTo(spot('sdr', 'ant').y, 6);
    expect(spot('sdr-coax', 'a').x).toBeLessThan(spot('sdr-adapter', 'b').x);
  });

  it('the antenna feed is at the hub of the ground plane, inside the drawing, not on the box edge', () => {
    const box = layout.boxes.get('sdr-ant');
    if (!box) throw new Error('no antenna box');
    expect(box.art).toBe('groundPlane');
    const s = spot('sdr-ant', 'in');
    expect(s.x).toBeGreaterThan(box.x + box.w * 0.4);
    expect(s.x).toBeLessThan(box.x + box.w * 0.6);
    expect(s.y).toBeGreaterThan(box.y + box.h * 0.4);
    expect(s.y).toBeLessThan(box.y + box.h * 0.7);
  });

  it('pictured parts take their bench size from the art data, keeping the picture aspect', () => {
    for (const id of ['sdr', 'sdr-adapter', 'sdr-ant']) {
      const box = layout.boxes.get(id);
      if (!box?.art) throw new Error(`${id} is not drawn as a picture`);
      const art = EQUIPMENT_ART[box.art];
      expect([box.w, box.h], id).toEqual(art.size);
      expect(box.w / box.h, id).toBeCloseTo(art.width / art.height, 1);
    }
  });

  it('a pictured adapter turned round (SMA end facing left) is drawn mirrored', () => {
    const box = layout.boxes.get('sdr-adapter');
    if (!box) throw new Error('no adapter box');
    expect(deviceShape({ ...box, mirrored: false }, { powered: false, passive: true })).not.toContain('scale(-1,1)');
    expect(deviceShape({ ...box, mirrored: true }, { powered: false, passive: true })).toContain('scale(-1,1)');
  });

  it('the laptop USB port faces the SDR (left edge) and the laptop is right of the SDR', () => {
    expect(spot('laptop', 'usb1').side).toBe('left');
    expect(layout.boxes.get('laptop')?.x).toBeGreaterThan(layout.boxes.get('sdr')?.x ?? Number.POSITIVE_INFINITY);
  });

  it('the adapter SMA plug side (a) faces the SDR and the UHF jack side (b) faces the coax', () => {
    expect(spot('sdr-adapter', 'a').x).toBeGreaterThan(spot('sdr-adapter', 'b').x);
    expect(spot('sdr-adapter', 'a').side).toBe('right');
    expect(spot('sdr-adapter', 'b').side).toBe('left');
  });

  it('each coax end faces the part it is plugged into, and the antenna feed faces the coax', () => {
    expect(spot('sdr-coax', 'a').x).toBeGreaterThan(spot('sdr-coax', 'b').x);
    expect(spot('sdr-ant', 'in').side).toBe('right');
    expect(spot('sdr-ant', 'in').x).toBeLessThan(spot('sdr-coax', 'b').x);
  });

  it('every cable leaves each port toward the port it joins (left/right edges only)', () => {
    for (const c of connections) {
      const a = spot(c.a.deviceId, c.a.portId);
      const b = spot(c.b.deviceId, c.b.portId);
      expect(a.side === 'right' ? b.x >= a.x : b.x <= a.x, `${c.id} from ${a.deviceId}`).toBe(true);
      expect(b.side === 'right' ? a.x >= b.x : a.x <= b.x, `${c.id} from ${b.deviceId}`).toBe(true);
    }
  });

  it('a drawn (unpictured) adapter puts the narrow SMA end on the a side and the wide UHF body on the b side', () => {
    const pictured = layout.boxes.get('sdr-adapter');
    if (!pictured) throw new Error('no adapter box');
    const box = { ...pictured, art: undefined };
    const rects = (side: 'left' | 'right') =>
      [
        ...deviceShape(box, { powered: false, passive: true, adapterSideA: side }).matchAll(/<rect class="bd-metal" x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="([\d.]+)"/gu),
      ].map((m) => ({
        x: Number(m[1]),
        h: Number(m[3]),
      }));
    for (const side of ['left', 'right'] as const) {
      const [sma, uhf] = rects(side);
      expect(sma.h).toBeLessThan(uhf.h);
      expect(side === 'left' ? sma.x < uhf.x : sma.x > uhf.x).toBe(true);
    }
  });
});
