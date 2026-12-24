/**
 * Makes src/site3d/catalog/parts-catalog.json from the model files. Run it again when a model changes:
 *   npx tsx scripts/site3d-catalog.mts [--models <folder with models/ and props/>]
 *
 * A tag of a model is a port when its `kind` names a connector (see site3d-ports.mts), or when a cable of connections.json ends at it. The
 * second rule finds the few whose kind is a word for something else, such as the electrical panel or a network card.
 * Two tags with one label cannot be told apart by a cable, so the first is the port, as in the art scripts.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { stationsIn } from './site3d-station-new.mjs';
import { solidsOf } from './site3d-solids.mts';
import type { PartsCatalog, PartType, SiteLayout, Vec3 } from '../src/site3d/layout/site-layout';
import { validate } from '../src/site3d/layout/validate';
import { CATALOG_FILE, artConnections, artLayout, boxOf, MODELS, readJson } from './site3d-art.mts';
import { KINDS, markUsed, portFacts, SOUNDS_LIKE_ONE, unusedOverrides } from './site3d-ports.mts';

const OUT = CATALOG_FILE;
const SOURCE = 'The models are build outputs, not in git: build them in the art folder (bash build.sh, see its README) or copy them from a checkout that has built them.';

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
const needed = (path: string): string => {
  const file = join(MODELS, path);
  if (!existsSync(file)) throw new Error(`Missing ${file}. ${SOURCE}`);

  return file;
};
const files = (folder: string, ext: string): string[] =>
  readdirSync(needed(folder))
    .filter((f) => f.endsWith(ext))
    .map((f) => basename(f, ext))
    .sort();

const before = existsSync(OUT) ? readJson<PartsCatalog>(OUT) : {};
const models = files('models', '.json');
const propModels = files('props', '.glb');
// A model that is not there would drop out of the catalog without a word
const lost = Object.keys(before).filter((m) => !models.includes(m) && !propModels.includes(m));
if (lost.length) {
  throw new Error(`Missing from ${MODELS}: ${lost.map((m) => `models/${m}.json and .glb, or props/${m}.glb`).join('; ')}. ${SOURCE} A model that was retired is taken out of ${OUT} by hand.`);
}

/** Builds that are behind the game's packed models: their entry stays as it is until the model is built again */
const keep = readJson<Record<string, { builds: string[]; why: string }>>('scripts/site3d-catalog-keep.json');
const kept: string[] = [];
const buildOf = (model: string): string =>
  createHash('sha256')
    .update(readFileSync(needed(`models/${model}.json`)))
    .update(readFileSync(needed(`models/${model}.glb`)))
    .digest('hex')
    .slice(0, 16);

/** Cables run past, through or over these, so their shape counts and not only their size */
const SHAPED = new Set([
  'cable-tray',
  'lacing-rod',
  'rack', 'rack-wide', 'pdu', 'hpa-slides', 'exhaust-duct-a', 'exhaust-duct-b', 'exhaust-section-a', 'exhaust-section-b', 'wg-section-a', 'wg-section-b', 'hpa-waveguide', 'wg-switch',
  'coupler', 'dummy-load', 'splitter-2way', 'if-filter', 'notch-filter', 'analyzer-selector', 'sit-stand-desk', 'sit-stand-desk-up', 'workstation', 'monitor', 'laptop', 'usb-charger',
]);
const catalog: Record<string, PartType> = {};
const repeated: string[] = [];
for (const model of models) {
  if (keep[model]?.builds.includes(buildOf(model))) {
    if (!before[model]) throw new Error(`${model} is kept in site3d-catalog-keep.json, and ${OUT} has no entry to keep`);
    catalog[model] = before[model];
    kept.push(model);
    for (const { label } of before[model].ports) markUsed(`${model}:${label}`);
    continue;
  }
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
  catalog[model] = { model, title, size: each(size, meters), ...(racked.has(base) ? { rackUnits: layout.heights[base] ?? 1 } : {}), ...(SHAPED.has(base) ? { solids: solidsOf(needed(`models/${model}.glb`)) } : {}), ports: [...ports.values()] };
}
for (const model of propModels) {
  if (catalog[model]) throw new Error(`${model} is both a model and a prop`);
  const { min, max } = boxOf(join(MODELS, `props/${model}.glb`));
  const words = model.replace(/-([ab])$/u, '').replaceAll('-', ' ');
  catalog[model] = { model, title: words[0].toUpperCase() + words.slice(1), size: each([max.x - min.x, max.y - min.y, max.z - min.z], (m) => Number(m.toFixed(5))), ports: [] };
}

// A connector that a station's cable ends at must not go away or change its name
for (const station of stationsIn('src/site3d/layout')) {
  const layout = readJson<SiteLayout>(`src/site3d/layout/${station}.json`);
  const gone = validate(layout, catalog).filter((p) => p.code === 'missing-port' && !p.subject.startsWith('@') && !validate(layout, before).some((b) => b.code === p.code && b.subject === p.subject));
  if (gone.length) throw new Error(`${station} has cables at connectors that the models no longer have: ${gone.map((p) => p.subject).join(', ')}. ${SOURCE}`);
}

const left = unusedOverrides();
if (left.length) console.log(`site3d-port-overrides.json names connectors that no model has: ${left.join(', ')}`);

const line = ({ ports, ...part }: PartType): string =>
  `${JSON.stringify(part).slice(0, -1)},"ports":[${ports.map((p) => `\n    ${JSON.stringify(p)}`).join(',')}${ports.length ? '\n  ' : ''}]}`;
const made: PartsCatalog = catalog;
writeFileSync(OUT, `{\n${Object.entries(made).map(([id, part]) => `  ${JSON.stringify(id)}: ${line(part)}`).join(',\n')}\n}\n`);

const all = Object.values(made);
console.log(`${OUT}: ${all.length} models, ${all.filter((p) => p.rackUnits).length} for racks, ${all.reduce((n, p) => n + p.ports.length, 0)} ports`);
if (kept.length) console.log(`Kept as they were, the art build is behind the game (site3d-catalog-keep.json): ${kept.join(', ')}`);
console.log(`Second tag of the same label, left out: ${repeated.join(', ')}`);
for (const { model, size, rackUnits } of all) if (rackUnits && Math.abs(size[1] - rackUnits * 0.04445) > 0.002) console.log(`${model}: ${size[1]} m is not ${rackUnits} rack units`);
