/**
 * Turns the frames of a crash report into places in the source.
 *
 *   node scripts/client-errors/map-stack.mjs <folder with the .js.map files> <rows.json>
 *
 * rows.json: rows of signalrange_private.client_errors. The maps must come from a production build of the commit in the
 * row (`commit_sha`), made with the same PUBLIC_ settings: the names of the files hold a hash of what is in them.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import path from 'node:path';

const [folder, rowsFile] = process.argv.slice(2);
if (!folder || !rowsFile) throw new Error('usage: map-stack.mjs <folder with the maps> <rows.json>');
const files = new Map(readdirSync(folder, { recursive: true }).map((f) => [path.basename(f), path.join(folder, f)]));
const maps = new Map();

function place({ fn, file, line, col }) {
  const map = files.get(`${file}.map`);
  if (!map || !existsSync(map)) return `${fn} (${file}:${line}:${col}, no map)`;
  if (!maps.has(map)) maps.set(map, new SourceMap(JSON.parse(readFileSync(map, 'utf8'))));
  // Browsers count from 1, the map from 0.
  const hit = maps.get(map).findEntry(line - 1, col - 1);

  return hit.originalSource ? `${hit.name ?? fn} (${hit.originalSource}:${hit.originalLine + 1}:${hit.originalColumn + 1})` : `${fn} (${file}:${line}:${col}, not in the map)`;
}

for (const row of JSON.parse(readFileSync(rowsFile, 'utf8'))) {
  console.log(`${row.name}: ${row.message}  [${row.commit_sha}, ${row.scenario_id ?? 'no mission'}]`);
  for (const frame of row.frames) console.log(`    at ${place(frame)}`);
}
