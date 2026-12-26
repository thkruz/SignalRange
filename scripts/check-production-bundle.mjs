/**
 * Test and developer hooks must not be in the production build: `pnpm run bundle:hooks` after `pnpm run build`.
 *
 * Anything on `window` that shows or changes the game for a test belongs behind `if (__DEV_HOOKS__)`, which the production
 * build drops. A new hook gets its name in HOOKS. Exit code 0 when none is found, 1 when one is, 2 when there is no build.
 *
 * No module may be wrapped in eval either, as the "eval" source maps do: Safari then runs the workers 12 times slower.
 *
 * `advanceClock` is not in the list: the time skip a player may use has a method of that name. Its hook on `window` is set
 * in the same place as `simClockMs`, which is in the list.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const HOOKS = [
  'debugObjective',
  'advanceSimClock',
  'forceCompleteCurrentObjective',
  'debugSignalPath',
  'simClockMs',
  'missionElapsedMs',
  'missionSkippedMs',
  'simRunMs',
  '__fieldStatus',
  '__site3d',
  '__bench3d',
  '__srTest',
  '__SR_START_CHECKPOINT__',
  '__arrayControl',
  '__srExperimentProbe',
  '__rangeWatch',
  '__srPerf',
  '__srTree',
  'levelEditor',
  'DEVELOPER_MODE',
  'SR_E2E_FAST_UI',
  // The developer menu keeps these in src/dev-menu/dev-flags.ts; only reading them from `window` is a hook
  'window.AUTO_CLOSE_DIALOGS',
  'window.UNLOCK_ALL_SCENARIOS',
  'window.FORCE_ENGINEERING_BUTTON',
];
const hook = new RegExp(`(?<![\\w$])(?:${HOOKS.map((name) => name.replace('.', '\\.')).join('|')})(?![\\w$/])`, 'gu');

const dist = resolve(process.argv[2] ?? 'dist');
let files;
try {
  // `keeptrack/` is another program, built elsewhere
  files = readdirSync(dist, { recursive: true }).filter((file) => /\.(?:js|html)$/u.test(file) && !/^keeptrack[\\/]/u.test(file));
} catch {
  files = [];
}
if (!files.some((file) => /^main.*\.js$/u.test(file))) {
  console.error(`No main*.js in ${dist}. Run pnpm run build first.`);
  process.exit(2);
}

let found = 0;
for (const file of files) {
  const code = readFileSync(join(dist, file), 'utf8');
  const names = [...new Set(code.match(hook) ?? [])];
  if (/\beval\(/u.test(code) && code.includes('sourceURL=webpack')) names.push('modules wrapped in eval (devtool)');
  found += names.length;
  if (names.length) console.error(`FAIL  ${file}: ${names.join(', ')}`);
}
console.log(found ? `The production build has code that must not ship. Put test hooks behind __DEV_HOOKS__.` : `ok    no test hook in ${files.length} files`);
process.exit(found ? 1 : 0);
