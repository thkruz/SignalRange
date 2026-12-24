/**
 * @file places.test - The layout places everything, and today's rooms look as they did when rooms.json placed it
 */
import { existsSync, readFileSync } from 'node:fs';
import { placesOf, stand } from '@app/cctv/indoor/places';
import catalogFile from '@app/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { spotsWith } from '@app/site3d/layout/spots';
import { SITES } from '@app/site3d/sites';
import { MathUtils, Matrix4, Object3D } from 'three';
import { describe, expect, it } from 'vitest';

type Vector = [number, number, number];
interface Thing {
  id: string;
  at: Vector;
  rot?: Vector;
  tag?: string;
  spare?: string;
  stand?: boolean;
}
/** The placement fields of rooms.json, which the game no longer reads */
interface OldPlan {
  rack: { x: number; z: number; floor: number };
  neighbors: { x: number; units: [string, number, string?][] }[];
  units: [string, number, string?][];
  rack2?: { x: number; units: [string, number, string?][]; mounted: Thing[] };
  heights: Record<string, number>;
  shelf: [string, number][];
  things: Thing[];
  props: Thing[];
  mounted: Thing[];
  library?: string[];
  states: Record<string, unknown>;
}
interface Seen {
  model: string;
  name?: string;
  matrix: Matrix4;
}

const U = 0.04445;
/** Lowest point of the models that stood on their table by `stand`, meters */
const LOWEST: Record<string, number> = { omt: -0.045, lnb: -0.03495, 'analyzer-selector': -0.0127 };
const catalog = catalogFile as unknown as PartsCatalog;
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const matrixOf = (put: (o: Object3D) => void): Matrix4 => {
  const o = new Object3D();
  put(o);
  o.updateMatrix();

  return o.matrix;
};

/** What furnish.ts drew when rooms.json said where, up to d9137a15 */
function drawnThen(plan: OldPlan): Seen[] {
  const seen: Seen[] = [];
  const put = (model: string, at: Vector, rot: Vector = [0, 0, 0], name?: string, isMirrored = false): void =>
    void seen.push({
      model,
      name,
      matrix: matrixOf((o) => {
        o.position.set(...at);
        o.rotation.set(...(rot.map(MathUtils.degToRad) as Vector), 'YXZ');
        if (isMirrored) o.scale.x = -1;
      }),
    });
  const { rack, rack2, neighbors } = plan;
  const { z, floor } = rack;
  const middle = (id: string, u: number): number => floor + (u + (plan.heights[id] ?? 1) / 2) * U;
  const named = (id: string, tag?: string): string => (tag ? `${id}.${tag}` : id);
  for (const id of ['room', 'ops-room']) put(id, [0, 0, 0]);
  for (const [id, u, tag] of plan.units) {
    put(id, [rack.x, middle(id, u), z], undefined, named(id, tag));
    if (id === 'filter-shelf') for (const [f, dx] of plan.shelf) put(f, [rack.x + dx, middle(id, u) - 0.00145, z - 0.01], undefined, f);
  }
  if (rack2) {
    for (const [id, u, tag] of rack2.units) put(id, [rack2.x, middle(id, u), z], undefined, named(id, tag));
    put('rack-wide', [rack2.x, floor, z]);
    put('rack-door-wide', [rack2.x - 0.373, 0.045, z + 0.118], [0, -112, 0]);
    put('rack-rear-door-wide', [rack2.x + 0.373, 0.045, z - 1.008], [0, 72, 0]);
    put('rack-rear-door-wide', [rack2.x - 0.373, 0.045, z - 1.008], [0, 264, 0], undefined, true);
  }
  for (const n of neighbors) for (const [id, u] of n.units) put(id, [n.x, middle(id, u), z]);
  for (const [i, x] of [rack.x, ...neighbors.map((n) => n.x)].entries()) {
    put('rack', [x, floor, z]);
    put(i ? 'rack-door-reserved' : 'rack-door', [x - 0.298, 0.045, z + 0.118], [0, i ? 0 : -112, 0]);
    put('rack-rear-door', [x + 0.298, 0.045, z - 1.008], [0, i ? 180 : rack2 ? 96 : 72, 0]);
    put('rack-rear-door', [x - 0.298, 0.045, z - 1.008], [0, i ? 180 : 288, 0], undefined, true);
  }
  for (const [list, x] of [
    [plan.mounted, rack.x],
    [rack2?.mounted ?? [], rack2?.x ?? 0],
  ] as const) {
    for (const t of list) put(t.id, [x + t.at[0], floor + t.at[1], z + t.at[2]], t.rot, named(t.id, t.tag));
  }
  for (const t of plan.props) put(t.id, t.at, t.rot);
  for (const t of plan.things) put(t.id, [t.at[0], t.at[1] - (t.stand ? LOWEST[t.id] : 0), t.at[2]], t.rot, t.spare ? `spare:${t.spare}` : named(t.id, t.tag));

  return seen;
}

/** Millimeters, and degrees of the axis that turned most */
function apart(a: Matrix4, b: Matrix4): { mm: number; deg: number } {
  const [p, q] = [a.elements, b.elements];
  const mm = Math.hypot(p[12] - q[12], p[13] - q[13], p[14] - q[14]) * 1000;
  const turn = [0, 4, 8].map((i) => Math.hypot(p[i] - q[i], p[i + 1] - q[i + 1], p[i + 2] - q[i + 2]));

  return { mm, deg: MathUtils.radToDeg(2 * Math.asin(Math.min(1, Math.max(...turn) / 2))) };
}

const text = ({ elements: e }: Matrix4): string => `${[e[12], e[13], e[14]].map((n) => n.toFixed(4)).join(' ')} m, x axis ${[e[0], e[1], e[2]].map((n) => n.toFixed(3)).join(' ')}`;

// A station made in the level editor never had its places in rooms.json
describe.each(
  Object.values(SITES)
    .filter((s) => s.from === undefined)
    .map((s) => [s.station, s] as const)
)('%s', (station, site) => {
  const file = `public/${site.assets}rooms.json`;
  const layout = read(`src/site3d/layout/${station.toLowerCase()}.json`) as SiteLayout;

  // The room files are not in git, so a machine without them has nothing to compare
  it.skipIf(!existsSync(file))('puts everything where rooms.json had it, within 1 mm and 0.1 degree', () => {
    const plan = read(file) as OldPlan;
    const { shells, frames, units, closed, items } = placesOf(layout, catalog, plan.library);
    const now: Seen[] = [...shells, ...frames, ...units, ...closed, ...items].map((p) => ({
      model: p.model,
      name: 'name' in p ? (p.name as string) : undefined,
      matrix: matrixOf((o) => stand(o, p)),
    }));
    const wrong: string[] = [];
    const names = new Map<string, string>();
    for (const old of drawnThen(plan)) {
      const near = now
        .filter((n) => n.model === old.model)
        .sort((a, b) => apart(a.matrix, old.matrix).mm - apart(b.matrix, old.matrix).mm || apart(a.matrix, old.matrix).deg - apart(b.matrix, old.matrix).deg)[0];
      if (!near) {
        wrong.push(`${old.name ?? old.model}: ${text(old.matrix)} -> not there`);
        continue;
      }
      now.splice(now.indexOf(near), 1);
      const { mm, deg } = apart(old.matrix, near.matrix);
      if (mm > 1 || deg > 0.1) wrong.push(`${old.name ?? old.model}: ${text(old.matrix)} -> ${text(near.matrix)}`);
      if (old.name && near.name) names.set(old.name, near.name);
    }
    expect([...wrong, ...now.map((n) => `${n.name ?? n.model}: not there -> ${text(n.matrix)}`)]).toEqual([]);
    // The states of rooms.json and the behavior of the units go by these
    for (const name of Object.keys(plan.states)) expect(names.get(name)).toBe(name);
  });

  it('keeps the places in front of the parts until a part moves', () => {
    const { spots, written } = site.rooms;
    expect(spots.filter((s) => s.part && !written[s.part])).toEqual([]);
    const unit = spots.find((s) => layout.racks.some((r) => r.units.some((u) => u.part === s.part)))?.part;
    const middle = placesOf(layout, catalog).units.find((u) => u.part === unit)?.at ?? [0, 0, 0];
    const here = { ...written, [unit ?? '']: middle };
    const up: SiteLayout = { ...layout, racks: layout.racks.map((r) => ({ ...r, units: r.units.map((u) => (u.part === unit ? { ...u, u: u.u + 2 } : u)) })) };
    const [still, moved] = [layout, up].map((l) => spotsWith(l, catalog, spots, here));
    for (const [i, s] of spots.entries()) {
      expect(moved[i].eye[1] - still[i].eye[1]).toBeCloseTo(s.part === unit ? 2 * U : 0, 6);
      expect(moved[i].look[0]).toBeCloseTo(still[i].look[0], 6);
      if (s.part === unit) expect(still[i]).toBe(s);
    }
  });

  it('shows a rack that was added, and one that moved with its doors and units', () => {
    const [first] = layout.racks;
    const added = { ...first, id: 'rack-new', at: [first.at[0] - 3, first.at[1], first.at[2]] as Vector, turn: 90, units: [{ part: 'blank-1u.new', model: 'blank-1u', u: 0 }] };
    const old = placesOf(layout, catalog);
    const now = placesOf({ ...layout, racks: [{ ...first, at: [first.at[0], first.at[1], first.at[2] + 0.5] }, ...layout.racks.slice(1), added] }, catalog);
    expect(now.frames).toHaveLength(old.frames.length + 1);
    expect(now.units.find((u) => u.part === 'blank-1u.new')?.at[0]).toBeCloseTo(first.at[0] - 3, 6);
    const parts = new Set(first.units.map((u) => u.part));
    for (const [i, u] of old.units.entries()) if (parts.has(u.part)) expect(now.units[i].at[2] - u.at[2]).toBeCloseTo(0.5, 6);
    const door = (list: typeof old.items) => list.find((i) => i.name === 'rack-door.1')?.at[2] ?? 0;
    expect(door(now.items) - door(old.items)).toBeCloseTo(0.5, 6);
  });
});
