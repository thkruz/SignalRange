import type { Edit } from './edit';
import { add, turned } from './pose';
import { type Problem, type Refusal, refuse } from './problems';
import type { CableRoute, PartKey, PartsCatalog, SiteLayout, Vec3 } from './site-layout';
import { findPart, partTransform, rackPose } from './transform';

/** Every route that stands on nothing, points nowhere or takes no cable */
export function routeTrouble(layout: SiteLayout, catalog: PartsCatalog, route: CableRoute): Problem[] {
  const { id, room, on, type, path, width, depth, kinds, joins = [] } = route;
  const found: Problem[] = [];
  const wrong = (where: string, needs: string): void => {
    found.push({ code: 'bad-shape', subject: `${id}.${where}`, where: needs });
  };
  if (path.length < (type === 'pass' ? 1 : 2)) wrong('path', type === 'pass' ? 'at least one point' : 'at least two points');
  if (path.some((p) => p.some((n) => !Number.isFinite(n)))) wrong('path', 'points of three numbers');
  if (!(width > 0 && depth > 0)) wrong('width and depth', 'more than nothing');
  if (kinds.length === 0) wrong('kinds', 'at least one kind of cable');
  if (!layout.rooms.some((r) => r.id === room)) found.push({ code: 'unknown-room', subject: room, where: id });
  for (const other of joins) if (other === id || !layout.routes.some((r) => r.id === other)) found.push({ code: 'unknown-route', subject: other, where: id });
  if (on !== undefined) {
    const base = baseOf(layout, catalog, on);
    if (base.ok === false) found.push({ ...base.reason, where: id });
    else if (base.room !== room) found.push({ code: 'wrong-room', subject: id, where: on });
  }

  return found;
}

function baseOf(layout: SiteLayout, catalog: PartsCatalog, on: PartKey) {
  const rack = layout.racks.find((r) => r.id === on);

  return rack ? { ok: true as const, room: rack.room, ...rackPose(rack) } : partTransform(layout, catalog, on);
}

/** The points of a route in its room, wherever the thing it belongs to stands now */
export function routePath(layout: SiteLayout, catalog: PartsCatalog, route: CableRoute): { readonly ok: true; readonly path: readonly Vec3[] } | Refusal {
  if (route.on === undefined) return { ok: true, path: route.path };
  const base = baseOf(layout, catalog, route.on);

  return base.ok === false ? base : { ok: true, path: route.path.map((p) => add(base.at, turned(base.turn, p))) };
}

const checked = (layout: SiteLayout, catalog: PartsCatalog, route: CableRoute): Edit => {
  const [reason] = routeTrouble(layout, catalog, route);

  return reason ? { ok: false, reason } : { ok: true, layout };
};

export function addRoute(layout: SiteLayout, catalog: PartsCatalog, route: CableRoute): Edit {
  if (layout.routes.some((r) => r.id === route.id)) return refuse('duplicate-id', route.id, { where: 'routes' });

  return checked({ ...layout, routes: [...layout.routes, route] }, catalog, route);
}

export interface RouteMove extends Partial<Omit<CableRoute, 'id' | 'on'>> {
  /** The rack, rack unit or item to measure from; null leaves it to the room. A new `path` is measured from there. */
  readonly on?: PartKey | null;
  /** Shifts every point, for dragging the whole route */
  readonly by?: Vec3;
}

/** Changes a route. Its room follows from what it is `on`. */
export function moveRoute(layout: SiteLayout, catalog: PartsCatalog, id: string, { on: newOn, by, ...change }: RouteMove): Edit {
  const old = layout.routes.find((r) => r.id === id);
  if (!old) return refuse('unknown-route', id);
  const { on: oldOn, ...rest } = { ...old, ...change };
  const on = newOn === undefined ? oldOn : (newOn ?? undefined);
  const base = on === undefined ? undefined : (layout.racks.find((r) => r.id === on)?.room ?? roomOf(layout, on));
  const path = by ? rest.path.map((p) => add(p, by)) : rest.path;
  const route: CableRoute = { ...rest, path, room: change.room ?? base ?? rest.room, ...(on === undefined ? {} : { on }) };

  return checked({ ...layout, routes: layout.routes.map((r) => (r === old ? route : r)) }, catalog, route);
}

function roomOf(layout: SiteLayout, part: PartKey): string | undefined {
  const found = findPart(layout, part);

  return found && ('unit' in found ? found.rack.room : found.item.room);
}

/** Also takes its name out of the `joins` of the others */
export function withoutRoutes(layout: SiteLayout, gone: ReadonlySet<string>): SiteLayout {
  if (gone.size === 0) return layout;

  return {
    ...layout,
    routes: layout.routes
      .filter((r) => !gone.has(r.id))
      .map((r) => {
        if (!r.joins?.some((j) => gone.has(j))) return r;
        const { joins, ...route } = r;
        const left = joins.filter((j) => !gone.has(j));

        return left.length ? { ...route, joins: left } : route;
      }),
  };
}

export function removeRoute(layout: SiteLayout, id: string): Edit {
  return layout.routes.some((r) => r.id === id) ? { ok: true, layout: withoutRoutes(layout, new Set([id])) } : refuse('unknown-route', id);
}
