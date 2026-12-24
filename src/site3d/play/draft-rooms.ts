/**
 * @file draft-rooms - A station's rooms as an unsaved layout has them
 * @description The game places the parts by rooms.json, which the art tools write, and lays the cables by the layout. For a
 * test run both follow the draft. The frames and doors of the racks stay as rooms.json has them.
 */

import type { RoomsFile } from '@app/cctv/indoor/furnish';
import { Euler, MathUtils, Matrix4, Vector3 } from 'three';
import { placementOf } from '../cables/placement';
import type { Placement } from '../cables/ports';
import catalogFile from '../catalog/parts-catalog.json';
import type { PartKey, PartsCatalog, RackPlan, SiteLayout, Spot, Vec3 } from '../layout/site-layout';
import { SITES, type StationSite } from '../sites';
import type { TestRun } from './isolate';

type Thing = RoomsFile['things'][number];

const DOOR = /^rack-(?:rear-)?door/u;
/** The game names a part by its model and what follows the first dot of its key */
const tagOf = (part: PartKey): string | undefined => /\.(?<tag>.+)$/u.exec(part)?.groups?.tag;
/** Tenths of a millimeter and of a degree */
const round = (n: number): number => Math.round(n * 1e4) / 1e4;

function poseOf(placement: Placement, part: PartKey): { at: [number, number, number]; rot: [number, number, number] } | undefined {
  const points = (
    [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] as const
  ).map((p) => placement.place(part, p));
  if (points.some((p) => !p)) return undefined;
  const [at, ...axes] = points.map((p) => new Vector3(...(p as Vec3)));
  const [x, y, z] = axes.map((a) => a.sub(at));
  const { x: rx, y: ry, z: rz } = new Euler().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z), 'YXZ');

  return { at: at.toArray().map(round) as [number, number, number], rot: [rx, ry, rz].map((r) => round(MathUtils.radToDeg(r))) as [number, number, number] };
}

/** rooms.json with every part where the layout has it */
export function roomsOf(plan: RoomsFile, layout: SiteLayout, catalog: PartsCatalog): RoomsFile {
  const placement = placementOf(layout, catalog);
  const props = new Set([...plan.props.map((p) => p.id), ...(plan.library ?? [])]);
  const spares = plan.things.filter((t) => t.spare);
  const colors = new Map(plan.neighbors.flatMap((n) => n.units.map(([id, , color]) => [id, color] as const)));
  const unitsAt = (x: number): RackPlan['units'] => layout.racks.find((r) => Math.abs(r.at[0] - x) < 0.01)?.units ?? [];
  const units = (x: number): RoomsFile['units'] => unitsAt(x).map(({ model, u, part }) => [model, u, tagOf(part)]);

  const stand: Record<'things' | 'props', Thing[]> = { things: [], props: [] };
  for (const { part, model, spare } of layout.items) {
    const pose = DOOR.test(model) ? undefined : poseOf(placement, part);
    if (!pose) continue;
    const old = spare === undefined ? undefined : spares.find((t) => t.id === model);
    stand[props.has(model) ? 'props' : 'things'].push({ id: model, ...pose, ...(old ? { spare: old.spare } : { tag: tagOf(part) }) });
  }

  // rooms.json knows the heights of the units that it has itself, not of one that the draft adds
  const heights = Object.fromEntries(Object.values(catalog).flatMap(({ model, rackUnits }) => (rackUnits === undefined ? [] : [[model, rackUnits]])));

  return {
    ...plan,
    ...stand,
    heights: { ...heights, ...plan.heights },
    units: units(plan.rack.x),
    neighbors: plan.neighbors.map((n) => ({ ...n, units: unitsAt(n.x).map(({ model, u, color }) => [model, u, color ?? colors.get(model)]) })),
    ...(plan.rack2 ? { rack2: { ...plan.rack2, units: units(plan.rack2.x), mounted: [] } } : {}),
    mounted: [],
    shelf: [],
  };
}

/** A place in front of a unit goes with the unit */
export function spotsOf(spots: readonly Spot[], built: SiteLayout, draft: SiteLayout, catalog: PartsCatalog): Spot[] {
  const [then, now] = [placementOf(built, catalog), placementOf(draft, catalog)];

  return spots.map((spot) => {
    const [from, to] = [then, now].map((p) => (spot.part === undefined ? undefined : p.place(spot.part, [0, 0, 0])));
    if (!from || !to) return spot;
    const moved = (at: Vec3): Vec3 => [at[0] + to[0] - from[0], at[1] + to[1] - from[1], at[2] + to[2] - from[2]];

    return { ...spot, eye: moved(spot.eye), look: moved(spot.look) };
  });
}

/** Makes the draft the layout of its station. Only for the page of a test run, which ends with it. */
export async function useDraft({ site: name, layoutText }: TestRun): Promise<void> {
  const site: { -readonly [K in keyof StationSite]: StationSite[K] } = SITES[name];
  const catalog = catalogFile as unknown as PartsCatalog;
  const draft = JSON.parse(layoutText) as SiteLayout;
  const built = await site.layout();
  site.rooms = { ...site.rooms, spots: spotsOf(site.rooms.spots, built, draft, catalog) };
  site.layout = () => Promise.resolve(draft);

  const ask = window.fetch;
  window.fetch = async (input, init) => {
    const response = await ask(input, init);
    const url = input instanceof Request ? input.url : String(input);
    if (!response.ok || !url.endsWith(`${site.assets}rooms.json`)) return response;

    return Response.json(roomsOf((await response.json()) as RoomsFile, draft, catalog));
  };
}
