/**
 * Records for which placement the light of a station was baked. Run it right after a bake, with the layout that was baked:
 * npx tsx scripts/site3d-light-baked.mts vt-01
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { PartsCatalog, SiteLayout } from '../src/site3d/layout/site-layout';
import { lightRecord } from '../src/site3d/editor/light';

const [site] = process.argv.slice(2);
const file = `src/site3d/layout/${site}.json`;
if (!site || !existsSync(file)) throw new Error('Name a station that has a layout: npx tsx scripts/site3d-light-baked.mts vt-01');
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const record = lightRecord(read(file) as SiteLayout, read('src/site3d/catalog/parts-catalog.json') as PartsCatalog);
const out = `src/site3d/layout/${site}-light.json`;
writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
console.log(`${out}: ${Object.keys(record).length} parts`);
