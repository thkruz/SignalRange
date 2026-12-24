/**
 * Size budget of the production build. Run after `pnpm run build`: `pnpm run bundle:budget`.
 *
 * The entry file is what every visitor waits for before the first menu. It was 9.5 MB when it held every campaign.
 * When it goes over budget, a menu file most likely imports mission code: import it through
 * `src/mission-runtime` or `src/campaigns/campaign-loader.ts`. Raise a budget only with a reason in the commit.
 */
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const ENTRY_BUDGET = 2_600_000;
const FIRST_LOAD_BUDGET = 2_800_000;

const dist = resolve(process.argv[2] ?? 'dist');
let html;
try {
  html = readFileSync(join(dist, 'index.html'), 'utf8');
} catch {
  console.error(`No index.html in ${dist}. Run pnpm run build first.`);
  process.exit(2);
}
if (html.includes('sourceMappingURL=data') || readFileSync(join(dist, /src="\/?(main[^"]*\.js)"/u.exec(html)?.[1] ?? 'main.js'), 'utf8').includes('webpack/runtime/hot')) {
  console.error('This is a development build. Run pnpm run build first.');
  process.exit(2);
}

const files = [...html.matchAll(/(?:src|href)="\/?([^"]+\.(?:js|css))"/gu)].map((m) => m[1]).filter((f) => !f.includes('//'));
const sizes = files.map((file) => ({ file, raw: statSync(join(dist, file)).size, gzip: gzipSync(readFileSync(join(dist, file))).length }));
const entry = sizes.find((s) => s.file.startsWith('main'));
if (!entry) {
  console.error('No main*.js in index.html.');
  process.exit(2);
}

const total = sizes.reduce((sum, s) => sum + s.raw, 0);
const checks = [
  ['entry file', entry.raw, ENTRY_BUDGET],
  ['all scripts and styles in index.html', total, FIRST_LOAD_BUDGET],
];
for (const s of sizes) console.log(`${s.file}: ${s.raw} bytes, ${s.gzip} gzip`);
let isOver = false;
for (const [name, size, budget] of checks) {
  isOver ||= size > budget;
  console.log(`${size > budget ? 'OVER ' : 'ok   '} ${name}: ${size} of ${budget} bytes`);
}
process.exit(isOver ? 1 : 0);
