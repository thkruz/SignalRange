/**
 * Finds things in the rooms of a station that go through each other, that float, and cables that go through something solid.
 *   npx tsx scripts/site3d-overlaps.mts <gw-01|vt-01> [--all] [--shell] [--layout <layout.json>]
 * Contacts that are meant are in site3d-contacts.json, each with a reason. --all prints them too, --shell also compares
 * the things that are modeled inside the shells with each other.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { naturalPlan } from '../src/site3d/cables/natural';
import { placementOf } from '../src/site3d/cables/placement';
import { type CablePlan, CableRouter } from '../src/site3d/cables/route-cables';
import type { PartsCatalog, SiteLayout } from '../src/site3d/layout/site-layout';
import { SITES } from '../src/site3d/sites';
import { type Body, type Hit, overlap, type Point, pierced } from './site3d-body.mjs';
import { roomBodies } from './site3d-models.mjs';

/** Overlap that nobody sees, and that rounding makes, mm */
const TOUCH = 2;
/** An object may be this far above what carries it, mm */
const AIR = 3;
/** The end of a cable is in its socket, meters */
const PLUG = 0.05;

export interface Contact {
  /** Names of the two, as patterns that match the whole name */
  a: string;
  b: string;
  /** Up to this deep, mm */
  mm: number;
  why: string;
}
/** A fault, not a contact that is meant: what to change in the art or the router. Printed apart, never counted as meant. */
interface Known {
  fix?: string;
}

export interface Contacts {
  overlaps: (Contact & Known)[];
  /** Things that hang or are held, so that nothing is under them */
  held: { name: string; why: string }[];
  cables: ({ cable: string; through: string; why: string } & Known)[];
}
export interface Found {
  kind: 'overlap' | 'floats' | 'cable';
  a: string;
  b: string;
  mm: number;
  at: Point;
  out?: Point;
  why?: string;
  fix?: string;
}

const catalog = JSON.parse(readFileSync(new URL('../src/site3d/catalog/parts-catalog.json', import.meta.url), 'utf8')) as PartsCatalog;
const is = (pattern: string, name: string): boolean => new RegExp(`^(?:${pattern})$`, 'u').test(name);
export const readContacts = (): Contacts => JSON.parse(readFileSync(new URL('./site3d-contacts.json', import.meta.url), 'utf8'));

const reasonOf = (entry?: { why: string } & Known): Pick<Found, 'why' | 'fix'> => ({ why: entry?.why, fix: entry?.fix });

export function findOverlaps(bodies: readonly Body[], { overlaps }: Contacts, hasShells = false): Found[] {
  const found: Found[] = [];
  const list = [...bodies].sort((a, b) => a.low[0] - b.low[0]);
  for (const [i, a] of list.entries()) {
    for (let j = i + 1; j < list.length && list[j].low[0] < a.high[0]; j++) {
      const b = list[j];
      if (!hasShells && a.role === 'shell' && b.role === 'shell') continue;
      const hit: Hit | undefined = overlap(a, b);
      if (!hit || hit.depth <= TOUCH) continue;
      const known = overlaps.find((c) => (is(c.a, a.name) && is(c.b, b.name)) || (is(c.a, b.name) && is(c.b, a.name)));
      found.push({ kind: 'overlap', a: a.name, b: b.name, mm: hit.depth, at: hit.at, out: hit.out, ...(known && hit.depth <= known.mm ? { why: known.why, fix: known.fix } : {}) });
    }
  }

  return found.sort((x, y) => y.mm - x.mm);
}

/** Free things with nothing close under any part of them */
export function findFloating(bodies: readonly Body[], { held }: Contacts): Found[] {
  return bodies
    .filter((b) => b.role === 'free')
    .flatMap((body): Found[] => {
      const others = bodies.filter((b) => b !== body && [0, 2].every((k) => b.low[k] <= body.high[k] && b.high[k] >= body.low[k]) && b.low[1] <= body.low[1] + 0.03);
      let best = { gap: Infinity, at: [0, 0, 0] as Point, on: 'nothing' };
      const look = (from: Body, at: Point, to: Body, way: 1 | -1, on: string): void => {
        // From a little inside, so that a thing that is sunk in is not taken for one that floats
        for (const { t } of to.along([at[0], at[1] - way * 0.008, at[2]], 1, way, best.gap + 0.016)) {
          const gap = Math.abs(t - 0.008);
          if (gap < best.gap) best = { gap, at, on };
        }
      };
      for (const p of body.places(body.low, [body.high[0], body.low[1] + 0.03, body.high[2]])) for (const o of others) look(body, p, o, -1, o.name);
      if (best.gap * 1000 <= AIR) return [];
      const known = held.find((h) => is(h.name, body.name));

      return [{ kind: 'floats', a: body.name, b: best.on, mm: best.gap * 1000, at: best.at, why: known?.why }];
    })
    .sort((x, y) => y.mm - x.mm);
}

/** Cables whose middle line goes through a surface, away from their plugs */
export function findCables(bodies: readonly Body[], plan: Pick<CablePlan, 'cables'>, { cables }: Contacts): Found[] {
  return plan.cables.flatMap((cable) =>
    cable.runs.flatMap(({ points }): Found[] => {
      const far = (p: Point, q: Point): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      const long: number[] = [0];
      for (let i = 1; i < points.length; i++) long.push(long[i - 1] + far(points[i], points[i - 1]));
      const met = new Map<string, Found>();
      for (let i = 1; i < points.length; i++) {
        if (long[i - 1] < PLUG || long[i] > long[long.length - 1] - PLUG) continue;
        for (const b of bodies) {
          if ([0, 1, 2].some((k) => Math.max(points[i][k], points[i - 1][k]) < b.low[k] || Math.min(points[i][k], points[i - 1][k]) > b.high[k])) continue;
          const at = pierced(b, points[i - 1], points[i]);
          if (!at || met.has(b.name)) continue;
          const name = `${cable.id} ${cable.from} > ${cable.to}`;
          met.set(b.name, { kind: 'cable', a: name, b: b.name, mm: cable.radiusM * 2000, at, ...reasonOf(cables.find((c) => is(c.cable, name) && is(c.through, b.name))) });
        }
      }

      return [...met.values()];
    })
  );
}

/** The cables of a station as the game draws them */
export async function cablePlan(id: string): Promise<CablePlan> {
  const [layout, choices] = await Promise.all([SITES[id].layout(), SITES[id].choices()]);
  const fittings = layout.fittings ?? { outlets: {}, wallSockets: {}, exits: [] };

  const placement = placementOf(layout, catalog);

  return naturalPlan(new CableRouter().route({ layout, placement, fittings, choices }), { layout, placement });
}

export const folderOf = (id: string): string => `public/${SITES[id].assets.replace(/\/$/u, '')}`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { all: { type: 'boolean' }, shell: { type: 'boolean' }, layout: { type: 'string' } } });
  const [id] = positionals;
  if (!SITES[id]) throw new Error(`Give a station: ${Object.keys(SITES).join(' or ')}`);
  const start = performance.now();
  const { layout: file } = values;
  if (file) Object.assign(SITES[id], { layout: async () => JSON.parse(readFileSync(file, 'utf8')) as SiteLayout });
  const contacts = readContacts();
  const bodies = await roomBodies(folderOf(id), await SITES[id].layout());
  const found = [...findOverlaps(bodies, contacts, values.shell), ...findFloating(bodies, contacts), ...findCables(bodies, await cablePlan(id), contacts)];
  const list = (p: Point): string => p.map((v) => v.toFixed(3)).join(' ');
  for (const f of found.filter((x) => values.all || !x.why)) {
    console.log(`${f.kind.padEnd(8)} ${f.mm.toFixed(1).padStart(6)} mm  ${f.a} | ${f.b}  at ${list(f.at)}${f.out ? `  out ${f.out.map((v) => v.toFixed(1)).join(' ')}` : ''}${f.why ? `  (${f.why})` : ''}`);
  }
  const open = found.filter((f) => !f.why).length;
  const faults = found.filter((f) => f.fix);
  for (const fix of new Set(faults.map((f) => f.fix))) console.log(`known fault, ${faults.filter((f) => f.fix === fix).length} places  ${fix}`);
  console.log(`${id}: ${bodies.length} things, ${open} to look at, ${faults.length} known faults, ${found.length - open - faults.length} meant, ${((performance.now() - start) / 1000).toFixed(0)} s`);
  process.exitCode = open ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) void main();
