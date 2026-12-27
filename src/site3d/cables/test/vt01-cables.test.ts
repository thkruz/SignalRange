import { BatchedMesh, MeshStandardMaterial, Raycaster, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PlacedItem, SiteLayout, Vec3 } from '../../layout/site-layout';
import { CABLE_SPECS } from '../cable-kinds';
import { CableMeshes } from '../cable-meshes';
import { NEVER_CABLED, plugFor } from '../connectors';
import { type CableInput, type CablePlan, CableRouter, type RoutedRun, routeCables } from '../route-cables';
import { hasArt, loadVt01, type Station } from './vt01';

const MATERIALS = [
  'Rubber',
  'BlackOxide',
  'Plastic',
  'PlasticGrey',
  'PanelWhite',
  'KeyRed',
  'KeyGreen',
  'CableBlue',
  'CableGrey',
  'CableYellow',
  'Blue',
  'Nickel',
  'Gold',
  'Copper',
  'Aluminum',
  'Steel',
  'WaveguidePaint',
];

const far = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function swapped(s: Station, x: string, y: string): Station {
  const [rack, ...rest] = s.racks;
  const at = (part: string): number => rack.units.find((u) => u.part === part)?.u ?? Number.NaN;
  const places = new Map([
    [x, at(y)],
    [y, at(x)],
  ]);

  return { ...s, racks: [{ ...rack, units: rack.units.map((k) => ({ ...k, u: places.get(k.part) ?? k.u })) }, ...rest] };
}
const withItem = (s: Station, part: string, change: (i: PlacedItem) => Partial<PlacedItem>): Station => ({
  ...s,
  items: s.items.map((i) => (i.part === part ? { ...i, ...change(i) } : i)),
});

describe.skipIf(!hasArt)('the cables of the 9-meter station', { timeout: 120_000 }, () => {
  let station: Station;
  let input: (s: Station) => CableInput;
  let plan: CablePlan;
  const router = new CableRouter();
  /** The router as it is while a part is dragged: it starts from the station as built */
  const moved = (s: Station): CablePlan => {
    router.route(input(station));

    return router.route(input(s));
  };
  const attached = (p: CablePlan, s: Station): void => {
    const { placement, fittings } = input(s);
    for (const c of p.cables) {
      const ends = c.runs.flatMap((r) => r.ends);
      for (const ref of [c.from, c.to]) {
        const port = placement.port(ref);
        // The sockets of the building are a row of their own, not the one port of the shell
        if (!port || NEVER_CABLED.has(port.connector) || ref in fittings.outlets) {
          continue;
        }
        // A bus bar has a screw for each cable, side by side
        const end = ends.find((e) => far(e.at, port.at) < (port.connector === 'bus-bar' ? 0.03 : 0.0121));
        expect(end, `${c.id} at ${ref}`).toBeDefined();
        expect(end?.plug, `${c.id} at ${ref}`).toEqual(plugFor(port.connector, port.gender, ref));
      }
      for (const r of c.runs) {
        for (const e of r.ends) {
          expect(Math.min(far(e.at, r.points[0]), far(e.at, r.points[r.points.length - 1])), c.id).toBeLessThan(0.06);
        }
      }
    }
  };
  const run = (p: CablePlan, id: string): RoutedRun => p.cables.find((c) => c.id === id) as RoutedRun;

  beforeAll(() => {
    ({ station, input } = loadVt01());
    plan = router.route(input(station));
  }, 120_000);

  it('are all routed, and end in the plug that fits the connector', () => {
    const { placement, fittings } = input(station);
    const indoor = station.cables.filter((l) => [l.from, l.to].some((r) => placement.port(r)) && ![l.from, l.to].some((r) => !r.includes(':') && !r.startsWith('@')));
    // Breaker cabinet to breaker cabinet is an electrician's wiring: no cable is drawn
    const byHand = (r: string): boolean => {
      const port = placement.port(r);

      return port !== undefined && !NEVER_CABLED.has(port.connector);
    };
    // So is what runs from a panel to the outlets that are part of the room
    const isBuilding = (r: string): boolean => /^(?:ops-)?room:/u.test(r);
    const left = indoor
      .filter((l) => !l.joined && !(isBuilding(l.from) && isBuilding(l.to)))
      .filter((l) => byHand(l.from) || byHand(l.to))
      .filter((l) => !plan.cables.some((c) => c.id === l.id));
    expect(Object.keys(fittings.outlets).length).toBeGreaterThan(0);
    expect(left).toEqual([]);
    // Cables in each other's way are reported by name, not hidden
    for (const w of plan.warnings.filter((x) => x.other)) {
      expect(w.reason).toContain(w.cable);
      expect(w.reason).toContain(w.other);
    }
    attached(plan, station);
  });

  it('keep the smallest bend of their kind', () => {
    for (const c of plan.cables) {
      // A bend that is too tight is reported, not hidden
      if (!plan.warnings.some((w) => w.cable === c.id && w.reason.includes('bend'))) {
        expect(c.bendM * 1000, c.id).toBeGreaterThanOrEqual(CABLE_SPECS[c.kind].bend * 0.8);
      }
    }
  });

  it('are on routes for most of their length unless they are jumpers', () => {
    const { placement } = input(station);
    for (const c of plan.cables) {
      const [a, b] = [placement.port(c.from), placement.port(c.to)];
      if (c.kind === 'waveguide' || c.kind === 'dc' || c.lengthM < 0.8 || c.kind === 'stack' || (a && b && far(a.at, b.at) < 0.4)) {
        continue;
      }
      expect(c.on.length, `${c.id} ${c.from} to ${c.to}`).toBeGreaterThan(0);
    }
    const long = plan.cables.filter((c) => c.lengthM > 3 && c.on.length > 0);
    const share = long.reduce((s, c) => s + c.onRoutes, 0) / long.length;
    expect(share).toBeGreaterThan(0.7);
  });

  it('stay attached when two units change places, and the others are not touched', () => {
    const s = swapped(station, 'tx-modem.1', 'tx-modem.4');
    const after = moved(s);
    attached(after, s);
    const theirs = station.cables.filter((l) => /tx-modem\.[14]:/u.test(l.from + l.to)).map((l) => l.id);
    for (const id of router.changed) {
      expect(theirs).toContain(id);
    }
    for (const c of plan.cables) {
      if (!router.changed.has(c.id)) {
        expect(run(after, c.id).lengthM).toBe(c.lengthM);
      }
    }
  });

  it('follow a unit into another rack', () => {
    const [rack] = station.racks;
    const unit = rack.units.find((u) => u.part === 'gpsdo.B');
    if (!unit) {
      throw new Error('no such unit');
    }
    const near = { ...rack, id: 'spare', at: [rack.at[0] + 0.6, rack.at[1], rack.at[2]] as const, units: [unit] };
    const own = station.routes
      .filter((r) => r.on === rack.id)
      .map((r) => ({ ...r, id: r.id.replace(rack.id, 'spare'), on: 'spare', joins: r.joins?.map((j) => j.replace(rack.id, 'spare')) }));
    const s: Station = { ...station, racks: [{ ...rack, units: rack.units.filter((u) => u !== unit) }, near], routes: [...station.routes, ...own] };
    const after = moved(s);
    attached(after, s);
    const theirs = plan.cables.filter((c) => (c.from + c.to).includes('gpsdo.B:') && c.kind !== 'power');
    for (const c of theirs) {
      expect(run(after, c.id).lengthM, c.id).toBeGreaterThan(0.5);
    }
  });

  it('get longer when the analyzer moves away', () => {
    const theirs = plan.cables.filter((c) => c.on.length && (c.from + c.to).includes('spectrum-analyzer:'));
    expect(theirs.map((c) => c.id)).toEqual(['link-68', 'link-106', 'link-192']);
    const [near, away] = [0.3, 1.5].map((shift) => {
      const s = withItem(station, 'spectrum-analyzer', (i) => ({ at: [i.at[0] + shift, i.at[1], i.at[2]] }));
      const p = moved(s);
      attached(p, s);

      return p;
    });
    for (const c of theirs) {
      expect(run(near, c.id).lengthM - c.lengthM, c.id).toBeGreaterThan(0.15);
      expect(run(near, c.id).lengthM - c.lengthM, c.id).toBeLessThan(0.6);
      // Off the end of the bench a cable that finds no way says so. It does not hang through the room unnoticed.
      if (!away.warnings.some((w) => w.cable === c.id && w.reason.includes('goes straight'))) {
        expect(run(away, c.id).lengthM - c.lengthM, c.id).toBeGreaterThan(1.2);
        expect(run(away, c.id).lengthM - c.lengthM, c.id).toBeLessThan(2.2);
      }
    }
    expect(away.warnings.filter((w) => w.reason.includes('goes straight')).map((w) => w.cable)).toEqual(['link-58', 'link-68']);
  });

  it('do not depend on what was routed before in the pure function', () => {
    const [a, b] = [routeCables(input(station)), routeCables(input(station))];
    expect(a).toEqual(b);
  });

  it('are one mesh per material, each found by a ray and rebuilt alone', () => {
    const materials = Object.fromEntries(MATERIALS.map((name) => [name, new MeshStandardMaterial({ name })]));
    const meshes = new CableMeshes(materials);
    const live = new CableRouter();
    const start = live.route(input(station));
    expect(meshes.update(start)).toHaveLength(start.cables.length);
    expect(meshes.group.children.filter((m) => m instanceof BatchedMesh).length).toBeLessThanOrEqual(MATERIALS.length);
    expect(meshes.update(live.route(input(station)))).toEqual([]);

    const target = start.cables.find((c) => c.kind === 'waveguide') as RoutedRun;
    const [p, q] = target.runs[0].points;
    const middle = new Vector3((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
    const ray = new Raycaster(middle.clone().add(new Vector3(0, 0, -0.03)), new Vector3(0, 0, 1), 0, 0.1);
    expect(meshes.pick(ray)?.cable).toBe(target.id);

    const s = swapped(station, 'gpsdo.A', 'gpsdo.B');
    const built = meshes.update(live.route(input(s as Station & SiteLayout)));
    expect([...built].sort()).toEqual([...live.changed].sort());
    meshes.highlight(built[0]);
    meshes.dispose();
  });
});
