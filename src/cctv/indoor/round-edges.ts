import { BufferAttribute, BufferGeometry } from 'three';

/**
 * More pieces in the round parts of a model. An edge between two corners whose surfaces face different ways stands for a
 * curve: it gets a corner in its middle, out where the arc between them runs. Flat faces stay as they are.
 */

/** Edges that stand for a curve: how far the surface turns along them, and how long they are at least, meters */
const TURNS = { least: Math.cos((9 * Math.PI) / 180), most: Math.cos((100 * Math.PI) / 180) } as const;
const SHORTEST = 0.0006;
/**
 * The most a middle moves out, meters. Past that it is a large flat face whose corners share their light with a narrow
 * bevel, such as a board or a table top: it would swell like a pillow and hide what is mounted on it.
 */
const MOST_OUT = 0.003;
/** Corners closer than this are the same place */
const SAME = 2e5;

interface Middle {
  x: number;
  y: number;
  z: number;
  far: number;
}

export function roundEdges(geometry: BufferGeometry): BufferGeometry {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  if (!normal || Object.keys(geometry.morphAttributes).length > 0) return geometry;
  const { count } = position;
  const corners = geometry.index?.count ?? count;
  const at = (i: number): number => geometry.index?.getX(i) ?? i;

  const places = new Map<string, number>();
  const place = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(position.getX(i) * SAME)},${Math.round(position.getY(i) * SAME)},${Math.round(position.getZ(i) * SAME)}`;
    const known = places.get(key) ?? places.size;
    places.set(key, known);
    place[i] = known;
  }

  const total = places.size;
  const edge = (a: number, b: number): number => Math.min(place[a], place[b]) * total + Math.max(place[a], place[b]);
  const middles = new Map<number, Middle>();
  const look = (a: number, b: number): void => {
    const [ax, ay, az, bx, by, bz] = [position.getX(a), position.getY(a), position.getZ(a), position.getX(b), position.getY(b), position.getZ(b)];
    const [nx, ny, nz, mx, my, mz] = [normal.getX(a), normal.getY(a), normal.getZ(a), normal.getX(b), normal.getY(b), normal.getZ(b)];
    const turn = nx * mx + ny * my + nz * mz;
    if (turn > TURNS.least || turn < TURNS.most) return;
    const [dx, dy, dz] = [(bx - ax) / 2, (by - ay) / 2, (bz - az) / 2];
    if (dx * dx + dy * dy + dz * dz < (SHORTEST / 2) ** 2) return;
    // How far the middle lies from the plane of each end; both on the same side, or it is not an arc
    const first = dx * nx + dy * ny + dz * nz;
    const last = -(dx * mx + dy * my + dz * mz);
    if (first * last <= 0) return;
    const [x, y, z] = [-(first * nx + last * mx) / 4, -(first * ny + last * my) / 4, -(first * nz + last * mz) / 4];
    const far = x * x + y * y + z * z;
    if (far > MOST_OUT ** 2) return;
    const key = edge(a, b);
    if (far > (middles.get(key)?.far ?? 0)) middles.set(key, { x, y, z, far });
  };
  for (let i = 0; i < corners; i += 3) {
    const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
    look(a, b);
    look(b, c);
    look(c, a);
  }
  if (middles.size === 0) return geometry;

  const names = Object.keys(geometry.attributes);
  const values = names.map((name) => {
    const from = geometry.getAttribute(name);
    const list: number[] = [];
    for (let i = 0; i < count; i++) for (let k = 0; k < from.itemSize; k++) list.push(from.getComponent(i, k));

    return { name, size: from.itemSize, list };
  });
  const added = new Map<number, number>();
  let next = count;
  const middle = (a: number, b: number): number => {
    const out = middles.get(edge(a, b));
    if (!out) return -1;
    const key = Math.min(a, b) * count + Math.max(a, b);
    const known = added.get(key);
    if (known !== undefined) return known;
    for (const { name, size, list } of values) {
      const mean = Array.from({ length: size }, (_, k) => (list[a * size + k] + list[b * size + k]) / 2);
      if (name === 'position') {
        mean[0] += out.x;
        mean[1] += out.y;
        mean[2] += out.z;
      } else if (name === 'normal') {
        const long = Math.hypot(...mean) || 1;
        for (let k = 0; k < 3; k++) mean[k] /= long;
      }
      list.push(...mean);
    }
    added.set(key, next);

    return next++;
  };
  const index: number[] = [];
  for (let i = 0; i < corners; i += 3) {
    const v = [at(i), at(i + 1), at(i + 2)];
    const m = [middle(v[0], v[1]), middle(v[1], v[2]), middle(v[2], v[0])];
    const split = m.filter((x) => x >= 0).length;
    if (split === 0) index.push(...v);
    else if (split === 3) index.push(v[0], m[0], m[2], m[0], v[1], m[1], m[2], m[1], v[2], m[0], m[1], m[2]);
    else {
      // Turned so that the first edge is split, and with two split edges the third is not
      const r = split === 1 ? m.findIndex((x) => x >= 0) : (m.findIndex((x) => x < 0) + 1) % 3;
      const [a, b, c] = [v[r], v[(r + 1) % 3], v[(r + 2) % 3]];
      const [ab, bc] = [m[r], m[(r + 1) % 3]];
      if (split === 1) index.push(a, ab, c, ab, b, c);
      else index.push(ab, b, bc, a, ab, bc, a, bc, c);
    }
  }
  const round = new BufferGeometry();
  for (const { name, size, list } of values) round.setAttribute(name, new BufferAttribute(new Float32Array(list), size));
  round.setIndex(index);

  return round;
}
