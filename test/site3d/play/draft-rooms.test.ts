/**
 * @file draft-rooms.test - The rooms of a test run have every part where the draft has it
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RoomsFile } from '../../../src/cctv/indoor/furnish';
import catalogFile from '../../../src/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '../../../src/site3d/layout/site-layout';
import { roomsOf, spotsOf } from '../../../src/site3d/play/draft-rooms';
import { SITES } from '../../../src/site3d/sites';

const catalog = catalogFile as unknown as PartsCatalog;
const U = 0.04445;
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

/** Model and place of each part, in station meters, by the rules of furnish.ts. What is in `stands` gets its height from its table there. */
function places(plan: RoomsFile, stands: ReadonlySet<string>): Map<string, number[][]> {
  const out = new Map<string, number[][]>();
  const add = (id: string, at: number[]): void =>
    void out.set(
      id,
      [...(out.get(id) ?? []), at].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
    );
  const { x, z, floor } = plan.rack;
  const y = (id: string, u: number): number => floor + (u + (plan.heights[id] ?? 1) / 2) * U;
  for (const [id, u] of plan.units) {
    add(id, [x, y(id, u), z]);
    if (id === 'filter-shelf') for (const [f, dx] of plan.shelf) add(f, [x + dx, y(id, u) - 0.00145, z - 0.01]);
  }
  for (const [id, u] of plan.rack2?.units ?? []) add(id, [plan.rack2?.x ?? 0, y(id, u), z]);
  for (const n of plan.neighbors) for (const [id, u] of n.units) add(id, [n.x, y(id, u), z]);
  for (const t of plan.mounted) add(t.id, [x + t.at[0], floor + t.at[1], z + t.at[2]]);
  for (const t of plan.rack2?.mounted ?? []) add(t.id, [(plan.rack2?.x ?? 0) + t.at[0], floor + t.at[1], z + t.at[2]]);
  for (const t of [...plan.things, ...plan.props]) add(t.id, stands.has(t.id) ? [t.at[0], 0, t.at[2]] : t.at);

  return out;
}

describe.each(Object.values(SITES).map((s) => [s.station, s] as const))('%s', (station, site) => {
  const file = `public/${site.assets}rooms.json`;
  const layout = read(`src/site3d/layout/${station.toLowerCase()}.json`) as SiteLayout;

  // The room files are not in git, so a machine without them has nothing to compare
  it.skipIf(!existsSync(file))('leaves every part of the unchanged layout in its place', () => {
    const plan = read(file) as RoomsFile;
    const stands = new Set(plan.things.filter((t) => t.stand).map((t) => t.id));
    const [before, after] = [places(plan, stands), places(roomsOf(plan, layout, catalog), stands)];
    const wrong: string[] = [];
    for (const [id, at] of before) {
      const now = after.get(id) ?? [];
      const far = now.length === at.length ? Math.max(...at.map((p, i) => Math.hypot(...p.map((v, k) => v - now[i][k])))) : Number.POSITIVE_INFINITY;
      if (far > 0.002) wrong.push(`${id}: ${at.length} then, ${now.length} now, ${far.toFixed(3)} m`);
    }
    expect(wrong).toEqual([]);
  });

  it('moves a unit, and the place in front of it', () => {
    const spot = site.rooms.spots.find((s) => layout.racks.some((r) => r.units.some((u) => u.part === s.part)));
    expect(spot).toBeDefined();
    const draft: SiteLayout = { ...layout, racks: layout.racks.map((r) => ({ ...r, units: r.units.map((u) => (u.part === spot?.part ? { ...u, u: u.u + 2 } : u)) })) };
    const now = spotsOf(site.rooms.spots, layout, draft, catalog);
    for (const [i, s] of site.rooms.spots.entries()) {
      expect(now[i].eye[1] - s.eye[1]).toBeCloseTo(s.part === spot?.part ? 2 * U : 0, 4);
      expect(now[i].eye[0]).toBeCloseTo(s.eye[0], 6);
    }
  });
});
