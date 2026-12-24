/**
 * @file connectors - Finds each plug, socket and panel in the site models
 * @description The leads of a site are one model, plugs included. The build marks where each connection is; here the pieces of
 * the models that make up that connection are taken out as a mesh of their own, for picking and for the highlight.
 */

import type { Vec3 } from '@app/site3d/interaction/projection';
import * as THREE from 'three';
import { KIT_THINGS } from './kit-things';
import { cordKey, type SiteMode3d } from './site3d-map';

/** Where to look for the pieces of a connection */
export interface Connection {
  /** Models whose plugs belong to it: a piece counts when its middle is at the mark */
  leads: string[];
  /** The thing it is on: only pieces that lie completely in the mark count */
  device: string;
  /** Take the front of the device inside the mark as well (a panel with sockets) */
  panel?: boolean;
  /** Take the cord inside the mark as well (a cord without a plug) */
  cord?: boolean;
  /** Every surface of the device that is inside the mark, whatever it is made of (a thing that is part of a larger model) */
  whole?: boolean;
  /** How far around the mark plugs may lie, meters */
  around?: number;
}

/** The things of the field kit in a site; the camp and the forward post keep some of them in other models */
export const kitConnections = (mode: SiteMode3d): Record<string, Connection> =>
  Object.fromEntries(Object.entries(KIT_THINGS).flatMap(([key, { at }]) => (at[mode] ? [[key, { leads: [], device: at[mode].part, whole: true }]] : [])));

const WIRING = ['table-wiring', 'modem-wiring'];

export const CONNECTIONS: Record<string, Connection> = {
  'router:dc': { leads: WIRING, device: 'skylink-router' },
  'modem:dc': { leads: WIRING, device: 'vsat-modem' },
  'ps:ac-out': { leads: WIRING, device: 'power-station', panel: true },
  'ps:dc-out': { leads: WIRING, device: 'power-station', panel: true },
  'ps:in': { leads: ['generator-lead', 'generator-lead-inside', ...WIRING], device: 'power-station' },
  'strip:router': { leads: WIRING, device: 'power-strip' },
  'strip:modem': { leads: WIRING, device: 'power-strip' },
  'strip:in': { leads: WIRING, device: 'power-strip', cord: true },
  'generator:out': { leads: ['generator-lead'], device: 'generator', panel: true },
  'generator:fuel': { leads: [], device: 'generator' },
  'skylink-cable:router': { leads: ['skylink-cable', 'skylink-cable-inside'], device: 'skylink-router', around: 0.032 },
  'skylink-cable:dish': { leads: ['skylink-cable'], device: 'skylink-dish', around: 0.032 },
  'vsat-ifl:modem': { leads: ['vsat-ifl', 'vsat-ifl-inside'], device: 'vsat-modem', around: 0.032 },
  'vsat-ifl:lnb': { leads: ['vsat-ifl', 'vsat-lnb'], device: 'vsat-lnb', around: 0.032 },
  'vsat-feed': { leads: ['vsat-lnb'], device: 'vsat-lnb', around: 0.032 },
};

/** The cords that are models of their own, with the connections and things they lead to */
export const CORD_ITEMS: Record<string, Cord> = {
  'skylink-power': { plugs: ['router:dc', 'strip:router'], things: ['skylink-router'] },
  'generator-lead': { plugs: ['generator:out', 'ps:in'], things: ['generator', 'power-station'] },
  'generator-lead-inside': { plugs: ['ps:in', 'generator:out'], things: ['power-station', 'generator'] },
};

/** What a cord counts as: one of its plugs in a close-up, or the thing it is plugged into from where the player stands */
export interface Cord {
  plugs: readonly string[];
  things: readonly string[];
}

/** A cord out of a model that has several */
export interface CordPiece extends Cord {
  item: string;
  geometry: THREE.BufferGeometry;
}

/** How near the end of a cord comes to the mark of its connection, meters. Other cords pass a little farther away. */
const ENDS: Record<string, number> = {
  'router:dc': 0.005,
  'modem:dc': 0.005,
  'strip:in': 0.01,
  'strip:router': 0.027,
  'strip:modem': 0.027,
  'ps:ac-out': 0.027,
  'ps:dc-out': 0.04,
};
/** Higher than any cord on the table: the one of the tent lights */
const CLIMBS = 1.5;
/** A loose piece (a plug, a clip, the laptop's supply) goes with the cord this near */
const ON_CORD = 0.08;

/** A box in any direction: its middle, and per axis the direction and half the length */
interface Mark {
  middle: THREE.Vector3;
  axes: THREE.Vector3[];
  half: number[];
}

/** `corners` is one point, or the eight corners of a box counted in binary (one axis per bit) */
export function markOf(corners: readonly Vec3[]): Mark {
  const at = corners.map((c) => new THREE.Vector3(...c));
  const middle = at.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(at.length);
  const edges = at.length === 8 ? [at[1], at[2], at[4]].map((p) => p.clone().sub(at[0])) : [];

  return {
    middle,
    axes: edges.length > 0 ? edges.map((e) => e.clone().normalize()) : [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)],
    half: edges.length > 0 ? edges.map((e) => e.length() / 2) : [0, 0, 0],
  };
}

const within = (mark: Mark, p: THREE.Vector3, more: number): boolean => {
  const d = p.clone().sub(mark.middle);

  return mark.axes.every((a, i) => Math.abs(d.dot(a)) <= mark.half[i] + more);
};

export type Triangle = [THREE.Vector3, THREE.Vector3, THREE.Vector3];

/** The triangles that are drawn */
export function trianglesOf(g: THREE.BufferGeometry): Triangle[] {
  const p = g.getAttribute('position');
  const count = Math.min(g.index ? g.index.count : p.count, g.drawRange.count);
  const at = (i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(p, g.index ? g.index.getX(i) : i);

  return Array.from({ length: Math.floor(count / 3) }, (_, i): Triangle => [at(i * 3), at(i * 3 + 1), at(i * 3 + 2)]);
}

/** Pieces of a model that do not touch each other */
export function piecesOf(triangles: Triangle[]): Triangle[][] {
  const ids = new Map<string, number>();
  const parent: number[] = [];
  const root = (i: number): number => {
    let k = i;
    while (parent[k] !== k) {
      parent[k] = parent[parent[k]];
      k = parent[k];
    }

    return k;
  };
  const corner = (p: THREE.Vector3): number => {
    // Corners closer than a twentieth of a millimeter are one
    const key = `${Math.round(p.x * 2e4)},${Math.round(p.y * 2e4)},${Math.round(p.z * 2e4)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = parent.length;
      ids.set(key, id);
      parent.push(id);
    }

    return id;
  };
  const first = triangles.map((t) => {
    const [a, b, c] = t.map(corner);
    parent[root(b)] = root(a);
    parent[root(c)] = root(a);

    return a;
  });
  const pieces = new Map<number, Triangle[]>();
  triangles.forEach((t, i) => {
    const r = root(first[i]);
    const list = pieces.get(r);
    if (list) list.push(t);
    else pieces.set(r, [t]);
  });

  return [...pieces.values()];
}

/** Every cord of the shared wiring, with what it leads to */
export function cordPieces(cornersOf: (key: string) => readonly Vec3[], items: ReadonlyMap<string, THREE.Object3D>): CordPiece[] {
  const marks = Object.keys(ENDS).flatMap((key) => {
    const corners = cornersOf(key);

    return corners.length > 0 ? [{ key, mark: markOf(corners) }] : [];
  });
  const found: CordPiece[] = [];
  for (const item of WIRING) {
    const cords: Array<{ points: THREE.Vector3[]; triangles: Triangle[]; cord: Cord }> = [];
    const loose: Triangle[][] = [];
    items.get(item)?.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) {
        return;
      }
      const pieces = piecesOf(trianglesOf(o.geometry as THREE.BufferGeometry));
      if ((o.material as THREE.Material).name !== 'Cable') {
        loose.push(...pieces);

        return;
      }
      for (const triangles of pieces) {
        const points = triangles.flat();
        const plugs = marks
          // Where the modem has wiring of its own, the shared wiring only passes by it
          .filter(({ key }) => item === 'modem-wiring' || !items.has('modem-wiring') || !key.includes('modem'))
          .filter(({ key, mark }) => points.some((p) => within(mark, p, ENDS[key])))
          .map(({ key }) => key);
        cords.push({ points, triangles, cord: cordOf(plugs, points) });
      }
    });
    for (const triangles of loose) {
      const middle = new THREE.Box3().setFromPoints(triangles.flat()).getCenter(new THREE.Vector3());
      let best = ON_CORD;
      let owner: (typeof cords)[number] | undefined;
      for (const c of cords) {
        const d = Math.min(...c.points.map((p) => p.distanceTo(middle)));
        if (d < best) [best, owner] = [d, c];
      }
      owner?.triangles.push(...triangles);
    }
    for (const { cord, triangles } of cords) found.push({ ...cord, item, geometry: geometryOf(triangles) });
  }

  return found;
}

function cordOf(plugs: string[], points: readonly THREE.Vector3[]): Cord {
  if (plugs.includes('router:dc') || plugs.includes('strip:router')) {
    return { plugs: ['router:dc', 'strip:router'], things: ['skylink-router', 'power-strip'] };
  }
  if (plugs.length === 0) {
    const [low, high] = points.reduce(([a, b], p) => [Math.min(a, p.y), Math.max(b, p.y)], [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]);
    const thing = high - low > CLIMBS ? 'power-strip' : 'laptop';

    return { plugs: [thing], things: [thing] };
  }
  // The only other cord in the battery's sockets is the laptop's
  if (plugs.join() === 'ps:ac-out') {
    return { plugs: ['laptop', 'ps:ac-out'], things: ['laptop', 'power-station'] };
  }

  return { plugs, things: plugs.map((key) => CONNECTIONS[key].device) };
}

/**
 * The cords once some plugs are out: without what left the models, and with the end that hangs now. `leads` has the
 * plug and the cable that are drawn for each plug that is out, by model.
 */
export function cordsLeft(cords: readonly CordPiece[], items: ReadonlyMap<string, THREE.Object3D>, leads: ReadonlyMap<string, ReadonlyMap<string, Triangle[]>>): CordPiece[] {
  const nameOf = (t: Triangle): string => t.map((p) => p.toArray().join()).join();
  const there = new Map<string, Set<string>>();
  for (const item of new Set(cords.map((c) => c.item))) {
    const names = new Set<string>();
    items.get(item)?.traverse((o) => {
      if (o instanceof THREE.Mesh && !o.userData.hanging) for (const t of trianglesOf(o.geometry as THREE.BufferGeometry)) names.add(nameOf(t));
    });
    there.set(item, names);
  }

  return cords.map((c) => {
    const left = trianglesOf(c.geometry).filter((t) => there.get(c.item)?.has(nameOf(t)));
    const hanging = c.plugs.flatMap((plug) => leads.get(plug)?.get(c.item) ?? []);

    return { ...c, geometry: geometryOf([...left, ...hanging]) };
  });
}

/** The cords of each connection by model, to light them up with it */
export function cordsByPlug(cords: readonly CordPiece[]): Map<string, Map<string, THREE.BufferGeometry>> {
  const found = new Map<string, Map<string, THREE.BufferGeometry>>();
  for (const key of new Set(cords.flatMap((c) => c.plugs))) {
    const models = new Map<string, THREE.BufferGeometry>();
    for (const item of new Set(cords.map((c) => c.item))) {
      const mine = cords.filter((c) => c.item === item && c.plugs.includes(key));
      if (mine.length > 0) models.set(item, geometryOf(mine.flatMap((c) => trianglesOf(c.geometry))));
    }
    found.set(cordKey(key), models);
  }

  return found;
}

/** The part of the triangles inside the mark */
function cut(triangles: Triangle[], mark: Mark, more: number): Triangle[] {
  const sides = mark.axes.flatMap((a, i) => [1, -1].map((s) => ({ n: a.clone().multiplyScalar(s), d: s * a.dot(mark.middle) + mark.half[i] + more })));

  return triangles.flatMap((t) => {
    let shape: THREE.Vector3[] = t;
    for (const { n, d } of sides) {
      const next: THREE.Vector3[] = [];
      shape.forEach((p, i) => {
        const q = shape[(i + 1) % shape.length];
        const [u, v] = [n.dot(p) - d, n.dot(q) - d];
        if (u <= 0) next.push(p);
        if (u <= 0 !== v <= 0) next.push(p.clone().lerp(q, u / (u - v)));
      });
      shape = next;
      if (shape.length < 3) {
        return [];
      }
    }

    return shape.slice(2).map((p, i): Triangle => [shape[0], shape[i + 1], p]);
  });
}

function geometryOf(triangles: Triangle[]): THREE.BufferGeometry {
  return new THREE.BufferGeometry().setFromPoints(triangles.flat()).deleteAttribute('uv');
}

/** The pieces of one connection, by the model they come from */
export function connectionPieces(connection: Connection, corners: readonly Vec3[], items: ReadonlyMap<string, THREE.Object3D>): Map<string, THREE.BufferGeometry> {
  const mark = markOf(corners);
  const found = new Map<string, THREE.BufferGeometry>();
  for (const name of new Set([connection.device, ...connection.leads])) {
    const take: Triangle[] = [];
    items.get(name)?.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.userData.hanging) {
        return;
      }
      if (connection.whole) {
        take.push(...trianglesOf(o.geometry as THREE.BufferGeometry).filter((t) => t.every((p) => within(mark, p, 0))));

        return;
      }
      const material = (o.material as THREE.Material).name;
      if (/^(?:Labels|Vinyl|Led)|Screen$/u.test(material)) {
        return;
      }
      // Far-away triangles cannot belong to it: skip the work of sorting them into pieces
      const box = new THREE.Box3().setFromObject(o);
      if (box.distanceToPoint(mark.middle) > 0.15) {
        return;
      }
      const triangles = trianglesOf(o.geometry as THREE.BufferGeometry);
      const isDevice = name === connection.device;
      if ((isDevice && connection.panel) || (connection.cord && material === 'Cable')) {
        take.push(...cut(triangles, mark, isDevice ? 0 : 0.01));
      }
      if (material === 'Cable') {
        return;
      }
      for (const piece of piecesOf(triangles)) {
        const size = new THREE.Box3().setFromPoints(piece.flat());
        const plug = connection.leads.includes(name) && within(mark, size.getCenter(new THREE.Vector3()), connection.around ?? 0.016);
        const socket = isDevice && !connection.panel && piece.every((t) => t.every((p) => within(mark, p, connection.around ? 0.026 : 0.002)));
        if (plug || socket) take.push(...piece);
      }
    });
    if (take.length > 0) {
      found.set(name, geometryOf(take));
    }
  }

  return found;
}
