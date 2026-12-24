/**
 * Makes src/site3d/catalog/parts-catalog.json from the model files. Run it again when a model changes:
 *   npx tsx scripts/site3d-catalog.mts [--models <folder with models/ and props/>]
 *
 * A tag of a model is a port when its `kind` names a connector (see site3d-ports.mts), or when a cable of connections.json ends at it. The
 * second rule finds the few whose kind is a word for something else, such as the electrical panel or a network card.
 * Two tags with one label cannot be told apart by a cable, so the first is the port, as in the art scripts.
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { solidsOf } from './site3d-solids.mts';
import type { PartsCatalog, PartType, Vec3 } from '../src/site3d/layout/site-layout';
import { CATALOG_FILE, artConnections, artLayout, boxOf, MODELS, readJson } from './site3d-art.mts';
import { KINDS, portFacts, SOUNDS_LIKE_ONE, unusedOverrides } from './site3d-ports.mts';

const OUT = CATALOG_FILE;

interface ModelFile {
  title: string;
  size: Vec3;
  tags: { label: string; kind: string; note: string; pos: Vec3; dir: Vec3 }[];
}

const meters = (mm: number): number => Number((mm / 1000).toFixed(5));
const each = (v: Vec3, f: (n: number) => number): Vec3 => [f(v[0]), f(v[1]), f(v[2])];
const layout = artLayout();
const { links, outside } = artConnections();

/** The kinds of the cables at each connector of a model */
const used = new Map<string, Set<string>>();
for (const [end, cable] of links.flatMap(([from, to, kind]) => [[from, kind], [to, kind]])) {
  const colon = end.indexOf(':');
  if (colon < 0) continue;
  const part = end.slice(0, colon);
  const ref = `${part.startsWith('@') ? outside[part.slice(1)][2] : part.split('.')[0]}:${end.slice(colon + 1)}`;
  used.set(ref, (used.get(ref) ?? new Set()).add(cable));
}
const racked = new Set([...layout.units, ...(layout.rack2?.units ?? []), ...layout.neighbors.flatMap((n) => n.units)].map(([id]) => id));
const files = (folder: string, ext: string): string[] =>
  readdirSync(join(MODELS, folder))
    .filter((f) => f.endsWith(ext))
    .map((f) => basename(f, ext))
    .sort();

/** Cables run past, through or over these, so their shape counts and not only their size */
const SHAPED = new Set([
  'rack', 'rack-wide', 'pdu', 'hpa-slides', 'exhaust-duct-a', 'exhaust-duct-b', 'exhaust-section-a', 'exhaust-section-b', 'wg-section-a', 'wg-section-b', 'hpa-waveguide', 'wg-switch',
  'coupler', 'dummy-load', 'splitter-2way', 'if-filter', 'notch-filter', 'analyzer-selector', 'sit-stand-desk', 'sit-stand-desk-up', 'workstation', 'monitor', 'laptop',
]);
const catalog: Record<string, PartType> = {};
const repeated: string[] = [];
for (const model of files('models', '.json')) {
  const { title, size, tags } = readJson<ModelFile>(join(MODELS, `models/${model}.json`));
  const ports = new Map<string, PartType['ports'][number]>();
  // The 230 V variants (-230) stand where their model stands, and their cables are its cables
  const base = model.replace(/-230$/u, '');
  for (const { label, kind, note, pos, dir } of tags) {
    const ref = `${model}:${label}`;
    const cables = used.get(`${base}:${label}`);
    const isKnown = Object.hasOwn(KINDS, kind);
    if (isKnown ? KINDS[kind] === null : !cables && !SOUNDS_LIKE_ONE.test(kind)) {
      if (cables) throw new Error(`A cable ends at ${ref}, which is a ${kind}`);
      continue;
    }
    if (ports.has(label)) repeated.push(ref);
    else ports.set(label, { label, at: each(pos, meters), out: each(dir, (n) => n + 0), ...portFacts(ref, label, kind, note ?? '', cables ?? new Set()) });
  }
  catalog[model] = { model, title, size: each(size, meters), ...(racked.has(base) ? { rackUnits: layout.heights[base] ?? 1 } : {}), ...(SHAPED.has(base) ? { solids: solidsOf(join(MODELS, `models/${model}.glb`)) } : {}), ports: [...ports.values()] };
}
for (const model of files('props', '.glb')) {
  if (catalog[model]) throw new Error(`${model} is both a model and a prop`);
  const { min, max } = boxOf(join(MODELS, `props/${model}.glb`));
  const words = model.replace(/-([ab])$/u, '').replaceAll('-', ' ');
  catalog[model] = { model, title: words[0].toUpperCase() + words.slice(1), size: each([max.x - min.x, max.y - min.y, max.z - min.z], (m) => Number(m.toFixed(5))), ports: [] };
}

const left = unusedOverrides();
if (left.length) console.log(`site3d-port-overrides.json names connectors that no model has: ${left.join(', ')}`);

const line = ({ ports, ...part }: PartType): string =>
  `${JSON.stringify(part).slice(0, -1)},"ports":[${ports.map((p) => `\n    ${JSON.stringify(p)}`).join(',')}${ports.length ? '\n  ' : ''}]}`;
const made: PartsCatalog = catalog;
writeFileSync(OUT, `{\n${Object.entries(made).map(([id, part]) => `  ${JSON.stringify(id)}: ${line(part)}`).join(',\n')}\n}\n`);

const all = Object.values(made);
console.log(`${OUT}: ${all.length} models, ${all.filter((p) => p.rackUnits).length} for racks, ${all.reduce((n, p) => n + p.ports.length, 0)} ports`);
console.log(`Second tag of the same label, left out: ${repeated.join(', ')}`);
for (const { model, size, rackUnits } of all) if (rackUnits && Math.abs(size[1] - rackUnits * 0.04445) > 0.002) console.log(`${model}: ${size[1]} m is not ${rackUnits} rack units`);
