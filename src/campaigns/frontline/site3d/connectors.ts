/**
 * @file connectors - Finds each plug, socket and panel in the site models
 * @description The leads of a site are one model, plugs included. The build marks where each connection is; here the pieces of
 * the models that make up that connection are taken out as a mesh of their own, for picking and for the highlight.
 */

import * as THREE from 'three';
import type { Vec3 } from './projection';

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
  /** How far around the mark plugs may lie, meters */
  around?: number;
}

const WIRING = ['table-wiring', 'modem-wiring'];

export const CONNECTIONS: Record<string, Connection> = {
  'router:dc': { leads: WIRING, device: 'skylink-router' },
  'modem:dc': { leads: WIRING, device: 'vsat-modem' },
  'ps:ac-out': { leads: WIRING, device: 'power-station', panel: true },
  'ps:dc-out': { leads: [], device: 'power-station', panel: true },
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
