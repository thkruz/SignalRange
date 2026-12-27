/**
 * Lays the cables of a station until none touches another one or goes into a part, and keeps the choices that led there.
 * The game starts from these, so that it does not have to search:
 *   npx tsx scripts/site3d-cable-choices.mts --layout <layout> --catalog <catalog> --choices <out> [--rounds 300]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { placementOf } from '../src/site3d/cables/placement';
import { CableRouter } from '../src/site3d/cables/route-cables';
import type { PartsCatalog, SiteLayout } from '../src/site3d/layout/site-layout';

const { values } = parseArgs({ options: { layout: { type: 'string' }, catalog: { type: 'string' }, choices: { type: 'string' }, rounds: { type: 'string', default: '300' } } });
if (!values.layout || !values.catalog || !values.choices) throw new Error('Name a --layout, a --catalog and the file for the --choices');
const layout = JSON.parse(readFileSync(values.layout, 'utf8')) as SiteLayout;
const catalog = JSON.parse(readFileSync(values.catalog, 'utf8')) as PartsCatalog;
const fittings = layout.fittings ?? { outlets: {}, wallSockets: {}, exits: [] };
const plan = new CableRouter(Number(values.rounds)).route({ layout, placement: placementOf(layout, catalog), fittings });
// Only what differs from the first choice, and nothing after that
const short = (all: readonly number[]): readonly number[] => all.slice(0, all.findLastIndex((c) => c > 0) + 1);
const lines = Object.entries(plan.choices).map(([id, c]) => `  ${JSON.stringify(id)}: ${JSON.stringify(short(c)).replaceAll(',', ', ')}`);
writeFileSync(values.choices, `{\n${lines.join(',\n')}\n}\n`);
for (const w of plan.warnings) console.log(`FAULT ${w.reason}`);
console.log(`${plan.cables.length} cables, ${plan.warnings.length} faults: ${values.choices}`);
if (plan.warnings.length) process.exitCode = 1;
