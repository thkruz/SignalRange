/**
 * Solid boxes of a model, for the cable router: the surface of the model in cells of 10 mm, neighbors joined into larger
 * boxes, each cut to what is really in it. Openings stay open.
 */
import { readFileSync } from 'node:fs';
import type { Solid, Vec3 } from '../src/site3d/layout/site-layout';

const CELL = 0.01;
const STEP = 0.005;
type Triangle = readonly [Vec3, Vec3, Vec3];
type Turn = readonly number[];

const READ = {
  5121: (b: Buffer, at: number): number => b.readUInt8(at),
  5123: (b: Buffer, at: number): number => b.readUInt16LE(at),
  5125: (b: Buffer, at: number): number => b.readUInt32LE(at),
  5126: (b: Buffer, at: number): number => b.readFloatLE(at),
} as const;
const BYTES = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 } as const;

const spin = ([x, y, z, w]: Turn, [a, b, c]: Vec3): Vec3 => {
  const [tx, ty, tz] = [2 * (y * c - z * b), 2 * (z * a - x * c), 2 * (x * b - y * a)];

  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
};

function trianglesOf(path: string): Triangle[] {
  const file = readFileSync(path);
  const jsonSize = file.readUInt32LE(12);
  const gltf = JSON.parse(file.toString('utf8', 20, 20 + jsonSize));
  const data = file.subarray(28 + jsonSize);
  const numbers = (n: number, wide: number): number[][] => {
    const a = gltf.accessors[n];
    const view = gltf.bufferViews[a.bufferView];
    const type = a.componentType as keyof typeof READ;
    const [start, stride] = [(view.byteOffset ?? 0) + (a.byteOffset ?? 0), view.byteStride ?? wide * BYTES[type]];

    return Array.from({ length: a.count }, (_, i) => Array.from({ length: wide }, (_, k) => READ[type](data, start + i * stride + k * BYTES[type])));
  };
  const found: Triangle[] = [];
  const visit = (n: number, place: (p: Vec3) => Vec3): void => {
    const node = gltf.nodes[n];
    const [turn, scale, move] = [node.rotation ?? [0, 0, 0, 1], node.scale ?? [1, 1, 1], node.translation ?? [0, 0, 0]];
    const here = (p: Vec3): Vec3 => {
      const q = spin(turn, [p[0] * scale[0], p[1] * scale[1], p[2] * scale[2]]);

      return place([q[0] + move[0], q[1] + move[1], q[2] + move[2]]);
    };
    for (const { attributes, indices } of node.mesh === undefined ? [] : gltf.meshes[node.mesh].primitives) {
      const points = numbers(attributes.POSITION, 3).map((p) => here(p as unknown as Vec3));
      const order = indices === undefined ? points.map((_, i) => i) : numbers(indices, 1).map(([i]) => i);
      for (let i = 0; i + 2 < order.length; i += 3) found.push([points[order[i]], points[order[i + 1]], points[order[i + 2]]]);
    }
    for (const child of node.children ?? []) visit(child, here);
  };
  for (const root of gltf.scenes[gltf.scene ?? 0].nodes) visit(root, (p) => p);

  return found;
}

export function solidsOf(path: string): Solid[] {
  const cells = new Map<string, { at: Vec3; low: number[]; high: number[] }>();
  const far = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  for (const [p0, p1, p2] of trianglesOf(path)) {
    // From one end of the shortest side, so that a long thin triangle takes few steps
    const [a, b, c] = [[p0, p1, p2] as const, [p1, p2, p0] as const, [p2, p0, p1] as const].sort((s, t) => far(s[0], s[1]) - far(t[0], t[1]))[0];
    const [m, n] = [Math.max(1, Math.ceil(far(a, b) / STEP)), Math.max(1, Math.ceil(far(a, c) / STEP))];
    for (let i = 0; i <= m; i++) {
      for (let j = 0; j / n <= 1 - i / m + 1e-9; j++) {
        const p = [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * i) / m + ((c[k] - a[k]) * j) / n);
        const at = p.map((v) => Math.floor(v / CELL)) as unknown as Vec3;
        const cell = cells.get(at.join(' ')) ?? { at, low: [...p], high: [...p] };
        cells.set(at.join(' '), cell);
        for (const k of [0, 1, 2]) {
          cell.low[k] = Math.min(cell.low[k], p[k]);
          cell.high[k] = Math.max(cell.high[k], p[k]);
        }
      }
    }
  }
  const boxes: Solid[] = [];
  const order = [...cells.values()].sort((p, q) => p.at[1] - q.at[1] || p.at[2] - q.at[2] || p.at[0] - q.at[0]);
  for (const first of order) {
    if (!cells.has(first.at.join(' '))) continue;
    const size = [1, 1, 1];
    const block = (s: readonly number[], from = [0, 0, 0]): string[] => {
      const keys: string[] = [];
      for (let x = from[0]; x < s[0]; x++) for (let y = from[1]; y < s[1]; y++) for (let z = from[2]; z < s[2]; z++) keys.push(`${first.at[0] + x} ${first.at[1] + y} ${first.at[2] + z}`);

      return keys;
    };
    for (const k of [0, 2, 1]) {
      for (;;) {
        const more = size.map((v, i) => (i === k ? v + 1 : v));
        if (!block(more, more.map((v, i) => (i === k ? v - 1 : 0))).every((id) => cells.has(id))) break;
        size[k]++;
      }
    }
    const inside = block(size).map((id) => {
      const cell = cells.get(id) as { low: number[]; high: number[] };
      cells.delete(id);

      return cell;
    });
    const edge = (side: 'low' | 'high', pick: (...v: number[]) => number): Vec3 => [0, 1, 2].map((k) => Math.round(inside.reduce((v, c) => pick(v, c[side][k]), inside[0][side][k]) * 1000)) as unknown as Vec3;
    boxes.push([edge('low', Math.min), edge('high', Math.max)]);
  }

  return boxes;
}
