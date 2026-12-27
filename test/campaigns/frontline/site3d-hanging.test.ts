import { CONNECTIONS, trianglesOf } from '@app/campaigns/frontline/site3d/connectors';
import HANGING from '@app/campaigns/frontline/site3d/hanging.json';
import { type Hang, HangingPlugs, tubeOf } from '@app/campaigns/frontline/site3d/hanging-plugs';
import { SOCKETS, TIPS } from '@app/campaigns/frontline/site3d/hanging-shapes';
import { siteStateOf } from '@app/campaigns/frontline/site3d/site3d-state';
import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';

/** A router with its cord: a straight cable of 30 rings along x, and a plug around its last 3 cm, next to a second plug */
function site(): Map<string, THREE.Object3D> {
  const named = (name: string): THREE.Material => Object.assign(new THREE.MeshBasicMaterial(), { name });
  const cable = new THREE.CylinderGeometry(0.003, 0.003, 0.29, 9, 29, true).rotateZ(Math.PI / 2).translate(0.145, 0, 0);
  const plug = new THREE.BoxGeometry(0.03, 0.012, 0.012).translate(0.275, 0, 0);
  const other = new THREE.BoxGeometry(0.03, 0.012, 0.012).translate(0.275, 0, 0.05);
  const join = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute([...plug.getAttribute('position').array, ...other.getAttribute('position').array], 3))
    .setAttribute('normal', new THREE.Float32BufferAttribute([...plug.getAttribute('normal').array, ...other.getAttribute('normal').array], 3))
    .setIndex([...(plug.index?.array ?? []), ...Array.from(other.index?.array ?? [], (i) => i + 24)]);
  const wiring = new THREE.Group().add(new THREE.Mesh(cable, named('Cable')), new THREE.Mesh(join, named('SoftBlack')));
  const router = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1).translate(0.34, 0, 0), named('Chrome')));

  return new Map<string, THREE.Object3D>([
    ['table-wiring', wiring],
    ['skylink-router', router],
  ]);
}

const HANG: Hang = {
  cable: 'table-wiring',
  pieces: [[0.275, 0, 0]],
  end: [0.29, 0, 0],
  face: [0.29, 0, 0],
  out: [-1, 0, 0],
  side: [0, 1, 0],
  rings: 10,
  path: [
    [0.19, 0, 0],
    [0.18, 0.02, 0],
    [0.16, -0.05, 0],
    [0.15, -0.09, 0],
  ],
  turn: [0, 0, -Math.SQRT1_2, Math.SQRT1_2],
};
const indices = (items: Map<string, THREE.Object3D>): number[][] =>
  items.get('table-wiring')!.children.flatMap((c) => (c instanceof THREE.Mesh ? [[...c.geometry.index!.array, c.geometry.drawRange.count]] : []));

describe('a plug that is out', () => {
  let items: Map<string, THREE.Object3D>;
  let plugs: HangingPlugs;
  beforeEach(() => {
    items = site();
    plugs = new HangingPlugs(items, { 'router:dc': HANG });
  });
  const wiring = (): THREE.Mesh[] => items.get('table-wiring')!.children as THREE.Mesh[];

  it('leaves its socket with the end of its cable, and the plug next to it stays', () => {
    expect(plugs.apply(['router:dc'])).toEqual(['router:dc']);
    const [cable, body] = wiring();
    const left = trianglesOf(body.geometry as THREE.BufferGeometry).flat();
    expect(left).toHaveLength(36);
    expect(left.every((p) => p.z > 0.04)).toBe(true);
    expect(Math.max(...trianglesOf(cable.geometry as THREE.BufferGeometry).flatMap((t) => t.map((p) => p.x)))).toBeCloseTo(0.19, 5);
  });

  it('hangs at the end of the drawn cable, which starts where the rest of it stops', () => {
    plugs.apply(['router:dc']);
    const drawn = wiring().filter((m) => m.userData.hanging === 'cable');
    expect(drawn).toHaveLength(1);
    const box = new THREE.Box3().setFromObject(drawn[0]);
    expect(box.max.x).toBeCloseTo(0.19, 2);
    const at = plugs.moved('router:dc', [0.29, 0, 0]);
    expect(at[0]).toBeCloseTo(0.15, 5);
    expect(at[1]).toBeCloseTo(-0.09, 5);
    const plug = new THREE.Box3().setFromPoints(plugs.pieces('router:dc')!.get('table-wiring')!);
    expect(plug.distanceToPoint(new THREE.Vector3(...at))).toBeLessThan(0.002);
  });

  it('goes back exactly as it was, and everything made for it is freed', () => {
    const before = indices(items);
    const count = wiring().length;
    plugs.apply(['router:dc']);
    let freed = 0;
    const made = [...items.values()].flatMap((o) => o.children as THREE.Mesh[]).filter((m) => m.userData.hanging);
    for (const m of made) m.geometry.addEventListener('dispose', () => freed++);
    expect(plugs.apply([])).toEqual(['router:dc']);
    expect(indices(items)).toEqual(before);
    expect(wiring()).toHaveLength(count);
    expect(freed).toBe(made.length);
    expect(plugs.pieces('router:dc')).toBeNull();
    expect(plugs.moved('router:dc', [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it('does nothing while nothing changes', () => {
    plugs.apply(['router:dc']);
    const made = wiring().slice();
    expect(plugs.apply(['router:dc'])).toEqual([]);
    expect(wiring()).toEqual(made);
  });

  it('leaves connectors alone that have no plug of their own, or whose pieces are not found', () => {
    const before = indices(items);
    const other = new HangingPlugs(items, { 'modem:dc': { ...HANG, pieces: [[0.2, 0, 0.3]] } });
    expect(other.apply(['modem:dc', 'vsat-feed'])).toEqual([]);
    expect(other.apply(['modem:dc'])).toEqual([]);
    expect(indices(items)).toEqual(before);
    expect(wiring()).toHaveLength(2);
  });
});

describe('the end of a cable', () => {
  it('is a closed tube of the same width along the whole way, facing out', () => {
    const ring = Array.from({ length: 9 }, (_, i) => new THREE.Vector3(0, Math.cos((i * 2 * Math.PI) / 9), Math.sin((i * 2 * Math.PI) / 9)).multiplyScalar(0.003));
    const tube = tubeOf(ring, [
      [0, 0, 0],
      [0.05, 0.01, 0],
      [0.09, -0.03, 0.02],
    ]);
    const p = tube.getAttribute('position');
    const n = tube.getAttribute('normal');
    for (let i = 0; i < p.count; i += 9) {
      const points = Array.from({ length: 9 }, (_, k) => new THREE.Vector3().fromBufferAttribute(p, i + k));
      const middle = points.reduce((s, q) => s.add(q), new THREE.Vector3()).divideScalar(9);
      for (const q of points) expect(q.distanceTo(middle)).toBeCloseTo(0.003, 5);
    }
    const [a, b, c] = trianglesOf(tube)[4];
    expect(
      b
        .clone()
        .sub(a)
        .cross(c.clone().sub(a))
        .dot(new THREE.Vector3().fromBufferAttribute(n, tube.index!.getX(12)))
    ).toBeGreaterThan(0);
  });
});

describe('the worked-out places', () => {
  it.each(['camp', 'post'] as const)('on the %s site are for known connectors with contacts to show', (mode) => {
    for (const [id, hang] of Object.entries(HANGING[mode] as Record<string, Hang>)) {
      expect(CONNECTIONS[id], id).toBeDefined();
      expect([...CONNECTIONS[id].leads, CONNECTIONS[id].device], id).toContain(hang.plug ?? hang.cable);
      expect(TIPS[id]?.().length, id).toBeGreaterThan(0);
      for (const s of [...TIPS[id](), ...(SOCKETS[id]?.() ?? [])]) expect(s.geometry.getAttribute('position').count).toBeGreaterThan(0);
      const [face, end] = [new THREE.Vector3(...hang.face), new THREE.Vector3(...hang.path[hang.path.length - 1])];
      expect(end.distanceTo(face), id).toBeLessThan(0.35);
      expect(
        hang.path.every(([, y]) => y > 0),
        id
      ).toBe(true);
    }
  });
});

describe('siteStateOf', () => {
  it('has the plugs that are out, and does not give away one that is only half in', () => {
    const seated: Record<string, string | null> = { 'router:dc': 'out', 'modem:dc': 'partial', 'ps:in': 'seated', 'vsat-feed': null };
    const plant = {
      getCableState: () => null,
      getWeather: () => 'clear',
      getTargetTraits: () => ({}),
      getConnectorIds: () => Object.keys(seated),
      getConnectorState: (id: string) => (seated[id] ? { seated: seated[id] } : null),
      isFaultActive: () => false,
      getPartState: () => null,
      getPowerReadings: () => ({ socWh: {}, capacityWh: {}, chargeW: 0, totalDrawW: 0 }),
    } as unknown as Parameters<typeof siteStateOf>[0];
    expect(siteStateOf(plant).out).toEqual(['router:dc']);
  });
});
