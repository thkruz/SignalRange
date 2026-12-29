/**
 * The full test round before a release: every unit test and every browser test, in groups, without a stop at a failure.
 *
 *   pnpm run test:round [--groups unit,c1] [--workers 4] [--out <folder>] [--fresh] [--plan]
 *
 * It builds the game once, runs each group, then repeats each failed test once, alone, on the same build. "Failed again" and
 * "passed alone" are facts for the person who sorts the list; both stay in it. It repairs nothing. The result is REPORT.md
 * and failures.json in the output folder. A round that was cut off goes on with the groups that are missing when it is started
 * again on the same commit; --fresh starts over. --plan prints the groups and runs nothing.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const stop = (text) => {
  console.error(text);
  process.exit(2);
};

const options = { groups: '', workers: '', out: '', fresh: false, plan: false };
const args = process.argv.slice(2).filter((arg) => arg !== '--');
while (args.length) {
  const name = args.shift().replace(/^--/u, '');
  if (!(name in options)) stop(`Unknown option "${name}". Known: ${Object.keys(options).map((key) => `--${key}`).join(' ')}`);
  if (typeof options[name] === 'boolean') options[name] = true;
  else options[name] = args.shift() || stop(`--${name} needs a value`);
}

// ---- What runs ----------------------------------------------------------------------------------------------------------
const specs = fs.readdirSync(path.join(root, 'e2e/specs')).filter((file) => file.endsWith('.spec.ts'));
/** Campaigns 4 and 5 are closed in 2.0.0; the last one is a tool and no test */
const leftOut = specs.filter((file) => /^(?:ccs-|signal-hunter-|c4-c5-|zz-capture)/u.test(file));
const open = specs.filter((file) => !leftOut.includes(file));
const take = (pattern) => {
  const taken = open.filter((file) => pattern.test(file));
  for (const file of taken) open.splice(open.indexOf(file), 1);
  return taken;
};
const alone = {
  // Real time: one page at a time
  realtime: { specs: take(/^sdr-engine\./u), workers: 1, project: 'realtime' },
  // The trip needs the real clock
  realclock: { specs: take(/^hpa-high-power-trip\./u), workers: 1, env: { SR_E2E_BURST: '0' } },
  // One mission of more than ten minutes
  long: { specs: take(/^ham-tech-s11-/u), workers: 1 },
};
const groups = {
  unit: { unit: true },
  c1: { specs: take(/^(?:scenario\d|hpa-|station-)/u) },
  c2: { specs: take(/^nats-eu-/u) },
  c3c6: { specs: take(/^(?:ham-tech-|ham-sdr-|ham-c3-|ham-bench|ham-mission-|bench-|frontline-|checkpoint-pilot-)/u) },
  rest: { specs: [...open] },
  ...alone,
  engines: { engines: true, workers: 1 },
};
const wanted = options.groups ? options.groups.split(',') : Object.keys(groups);
for (const name of wanted) if (!groups[name]) stop(`Unknown group "${name}". Known: ${Object.keys(groups).join(', ')}`);
for (const [name, group] of Object.entries(groups)) if (group.specs && !group.specs.length) stop(`Group "${name}" has no test files. Were they renamed?`);

if (options.plan) {
  for (const name of wanted) console.log(`${name}: ${groups[name].specs ? `${groups[name].specs.length} files` : 'whole suite'}`);
  console.log(`left out: ${leftOut.length} files (${leftOut.join(', ')})`);
  process.exit(0);
}

// ---- Is this computer ready ---------------------------------------------------------------------------------------------
const git = (...words) => spawnSync('git', words, { cwd: root, encoding: 'utf8' }).stdout.trim();
const commit = git('rev-parse', 'HEAD');
const dirty = git('status', '--porcelain', '--untracked-files=no');
if (dirty) stop(`This checkout has changes, so the result would belong to no commit:\n${dirty}`);
const strays = git('ls-files', '--others', '--exclude-standard', 'e2e', 'src', 'test');
if (strays) stop(`These files are not in the commit. Move them away first:\n${strays}`);
if (spawnSync(process.execPath, ['scripts/e2e/preflight.mjs'], { cwd: root, stdio: 'inherit' }).status !== 0) {
  stop('Repair the findings above first. Tests that cannot load would be missing from the result.');
}
for (const file of ['public/cctv/ham/bench', 'public/cctv/shared/units', 'public/cctv/sh-02']) {
  if (!fs.existsSync(path.join(root, file))) stop(`${file} is missing. Copy the pictures and 3D models into "public" first.`);
}
const programs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
const browser =
  process.env.SR_E2E_BROWSER ||
  ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'BraveSoftware/Brave-Browser/Application/brave.exe']
    .flatMap((file) => programs.map((folder) => path.join(folder, file)))
    .concat(process.platform === 'linux' ? ['/usr/bin/google-chrome-stable', '/usr/bin/microsoft-edge-stable', '/usr/bin/brave-browser'] : [])
    .find((file) => fs.existsSync(file));
if (!browser) stop('No installed Chrome, Edge or Brave was found. Set SR_E2E_BROWSER to the program file.');

const { chromium } = await import('@playwright/test');
const angle = process.env.SR_E2E_ANGLE || (process.platform === 'win32' ? 'd3d11' : 'vulkan');
const probe = await chromium.launch({ executablePath: browser, args: [`--use-angle=${angle}`, '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await probe.newPage();
const graphics = await page.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  return gl ? gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : '';
});
const browserVersion = probe.version();
await probe.close();
if (!graphics || /swiftshader|basic render|software/iu.test(graphics)) stop(`The browser draws 3D without the graphics chip (${graphics || 'no WebGL 2'}). The result would not count.`);

const GB = 1024 ** 3;
const freeGb = os.freemem() / GB;
if (freeGb < 5) stop(`Only ${freeGb.toFixed(1)} GB of memory is free. Close other programs.`);
const workers = options.workers ? Number(options.workers) : Math.max(1, Math.min(4, Math.floor(os.cpus().length / 3), Math.floor(freeGb / 3)));
if (!Number.isInteger(workers) || workers < 1) stop('--workers needs a whole number above 0');

// ---- Output folder ------------------------------------------------------------------------------------------------------
const out = path.resolve(options.out || path.join(root, 'test-results/full-round'));
const stateFile = path.join(out, 'state.json');
if (options.fresh) fs.rmSync(stateFile, { force: true });
fs.mkdirSync(out, { recursive: true });
let state = { commit, started: new Date().toISOString(), build: false, groups: {} };
if (fs.existsSync(stateFile)) {
  state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  if (state.commit !== commit) stop(`${out} holds a round of ${state.commit.slice(0, 8)}. Use --fresh, or another folder with --out.`);
}
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
state.computer = {
  processor: `${os.cpus()[0].model.trim()}, ${os.cpus().length} threads`,
  memory: `${Math.round(os.totalmem() / GB)} GB`,
  graphics,
  browser: `${path.basename(browser)} ${browserVersion}`,
  workers,
};
save();

// A computer that sleeps breaks tests that measure time. Say so in the report instead of leaving a riddle.
let lastTick = Date.now();
setInterval(() => {
  const gap = Date.now() - lastTick;
  if (gap > 120000) {
    state.sleeps = [...(state.sleeps ?? []), `${new Date(lastTick).toISOString()}, ${Math.round(gap / 60000)} min`];
    save();
  }
  lastTick = Date.now();
}, 10000).unref();

/** Runs a command into a log. No output for 35 minutes means that it hangs: the longest single test may take 25. */
const run = (command, log, env = {}) =>
  new Promise((resolve) => {
    const file = fs.openSync(log, 'w');
    const child = spawn(command, { cwd: root, shell: true, windowsHide: true, stdio: ['ignore', file, file], env: { ...process.env, PUBLIC_ASSETS_BASE_URL: '', ...env } });
    let isCutOff = false;
    const watch = setInterval(() => {
      if (Date.now() - fs.statSync(log).mtimeMs < 35 * 60000) return;
      isCutOff = true;
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
      else child.kill('SIGKILL');
    }, 30000);
    child.on('close', (code) => {
      clearInterval(watch);
      fs.closeSync(file);
      resolve({ code, isCutOff });
    });
  });

const clean = (text = '') => text.replace(/\u001b\[[0-9;]*[A-Za-z]/gu, '');
const short = (text) =>
  clean(text)
    .split('\n')
    .filter((line) => line.trim() && !/^\s+at /u.test(line))
    .slice(0, 8)
    .join('\n')
    .slice(0, 900);
const relative = (file) => path.relative(root, file).replaceAll('\\', '/');

const readBrowser = (file) => {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = { passed: 0, failed: 0, skipped: 0, notRun: 0, failures: [], problems: data.errors.map((error) => short(error.message)) };
  const walk = (suite, titles) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        const last = test.results.at(-1);
        if (!last || last.status === 'interrupted') result.notRun++;
        // Skipped by the test itself carries a note; skipped after a failure in a serial file does not
        else if (test.status === 'skipped') result[test.annotations.some((note) => note.type === 'skip' || note.type === 'fixme') ? 'skipped' : 'notRun']++;
        else if (test.status === 'expected') result.passed++;
        else {
          result.failed++;
          result.failures.push({
            file: `e2e/${spec.file}`,
            line: spec.line,
            project: test.projectName,
            title: [...titles, spec.title].join(' > '),
            seconds: Math.round(last.duration / 1000),
            error: short(last.errors.map((error) => error.message).join('\n') || last.status),
            where: last.errors.map((error) => error.location && `${relative(error.location.file)}:${error.location.line}`).filter(Boolean),
            pictures: last.attachments.filter((item) => item.contentType === 'image/png' && item.path).map((item) => item.path),
          });
        }
      }
    }
    for (const inner of suite.suites ?? []) walk(inner, [...titles, inner.title]);
  };
  for (const suite of data.suites) walk(suite, []);
  return result;
};
const readUnit = (file) => {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = { passed: data.numPassedTests, failed: 0, skipped: data.numPendingTests + data.numTodoTests, notRun: 0, failures: [], problems: [] };
  for (const suite of data.testResults) {
    const bad = suite.assertionResults.filter((test) => test.status === 'failed');
    const row = (title, error) => result.failures.push({ file: relative(suite.name), title, error: short(error), where: [], pictures: [] });
    for (const test of bad) row(test.fullName, test.failureMessages.join('\n'));
    if (!bad.length && suite.status === 'failed') row('(the file did not load)', suite.message);
  }
  result.failed = result.failures.length;
  return result;
};

const port = 41870;
const quote = (text) => `"${text}"`;
const start = async (name, group, files) => {
  const base = path.join(out, name);
  fs.rmSync(`${base}.json`, { force: true });
  const command = group.unit
    ? `npx vitest run ${files.map(quote).join(' ')} --reporter=default --reporter=json --outputFile.json=${quote(`${base}.json`)}`
    : `npx playwright test -c scripts/e2e/round.config.mjs --workers=${group.workers ?? workers} ${files.map(quote).join(' ')}`;
  const begin = Date.now();
  const ended = await run(command, `${base}.log`, {
    SR_DEV_PORT: String(port),
    // Without it, tests that need a finished build skip themselves, and the others read this shell's settings instead of the build's
    E2E_STATIC: '1',
    SR_ROUND_OUT: base,
    SR_ROUND_PROJECT: group.project ?? 'chromium',
    SR_E2E_BROWSER: browser,
    SR_E2E_ANGLE: angle,
    ...(group.engines ? { SR_ENGINES: '1' } : {}),
    ...group.env,
  });
  const result = fs.existsSync(`${base}.json`)
    ? (group.unit ? readUnit : readBrowser)(`${base}.json`)
    : { passed: 0, failed: 0, skipped: 0, notRun: 0, failures: [], problems: [`No result file. Last lines of ${name}.log:\n${clean(fs.readFileSync(`${base}.log`, 'utf8')).trim().split('\n').slice(-12).join('\n')}`] };
  if (ended.isCutOff) result.problems.push('Cut off: no output for 35 minutes.');
  if (!result.passed && !result.failed) result.problems.push('No test ran.');
  if (ended.code && !result.failed && !result.problems.length) result.problems.push(`Ended with code ${ended.code} and names no failure.`);
  return { ...result, minutes: Math.round((Date.now() - begin) / 6000) / 10 };
};

// ---- The report ---------------------------------------------------------------------------------------------------------
const report = () => {
  const lines = ['# Full test round', '', `Commit \`${commit}\`, started ${state.started}, written ${new Date().toISOString()}.`, ''];
  for (const [name, value] of Object.entries(state.computer)) lines.push(`- ${name}: ${value}`);
  for (const sleep of state.sleeps ?? []) lines.push(`- **The computer slept or stood still:** ${sleep}`);
  lines.push('', '| Group | Passed | Failed | Failed again alone | Skipped on purpose | Did not run | Minutes |', '|---|---|---|---|---|---|---|');
  for (const name of Object.keys(groups)) {
    const group = state.groups[name];
    if (!group) lines.push(`| ${name} | not started | | | | | |`);
    else lines.push(`| ${name} | ${group.passed} | ${group.failed} | ${group.failures.filter((test) => test.again === 'failed again').length} | ${group.skipped} | ${group.notRun} | ${group.minutes} |`);
  }
  lines.push('', `Left out on purpose: ${leftOut.length} files of Campaigns 4 and 5 and the checkpoint tool.`);
  for (const [name, group] of Object.entries(state.groups)) for (const problem of group.problems) lines.push('', `**${name}:** ${problem}`);
  let number = 0;
  for (const [name, group] of Object.entries(state.groups)) {
    if (group.failures.length) lines.push('', `## ${name}`);
    for (const test of group.failures) {
      lines.push('', `### ${++number}. ${test.title}`, '', `\`${test.file}${test.line ? `:${test.line}` : ''}\`${test.project ? `, ${test.project}` : ''} — **${test.again ?? 'not repeated yet'}**`, '', '```text', test.error, '```');
      if (test.where.length) lines.push(`At ${test.where.join(', ')}`);
      if (test.againError && test.againError !== test.error) lines.push('', 'Alone it failed differently:', '```text', test.againError, '```');
      for (const picture of test.pictures) lines.push(`Picture: ${path.relative(out, picture).replaceAll('\\', '/')}`);
    }
  }
  fs.writeFileSync(path.join(out, 'REPORT.md'), `${lines.join('\n')}\n`);
  fs.writeFileSync(
    path.join(out, 'failures.json'),
    JSON.stringify(
      Object.entries(state.groups).flatMap(([group, { failures }]) => failures.map((test) => ({ group, ...test }))),
      null,
      1
    )
  );
};

// ---- The round ----------------------------------------------------------------------------------------------------------
const say = (text) => console.log(`${new Date().toLocaleTimeString('en-US', { hour12: false })}  ${text}`);
say(`Round of ${commit.slice(0, 8)}, ${workers} browser workers, output in ${out}`);
// The folder is shared by every build in this checkout, so the build itself says which commit it is
const stamp = path.join(root, 'dist-e2e/round-commit.txt');
const isBuilt = () => fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === commit;
if (!(state.build && isBuilt()) && wanted.some((name) => name !== 'unit')) {
  say('build');
  const built = await run('pnpm run build:e2e', path.join(out, 'build.log'), {
    PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    PUBLIC_SUPABASE_ANON_KEY: 'local-e2e-anon-key',
    PUBLIC_USER_API_URL: 'http://127.0.0.1:54322',
  });
  if (built.code) stop(`The build failed. See ${path.join(out, 'build.log')}`);
  fs.writeFileSync(stamp, commit);
  state.build = true;
  save();
}
for (const name of wanted) {
  if (state.groups[name]) {
    say(`${name}: already done`);
    continue;
  }
  say(`${name} ...`);
  const result = await start(name, groups[name], groups[name].specs?.map((file) => `e2e/specs/${file}`) ?? []);
  state.groups[name] = result;
  save();
  report();
  say(`${name}: ${result.passed} passed, ${result.failed} failed, ${result.notRun} did not run, ${result.minutes} min${result.problems.length ? '. PROBLEM: see REPORT.md' : ''}`);
}
// After everything else, so that a repeat has the computer for itself
for (const name of wanted) {
  const group = groups[name];
  for (const [index, test] of state.groups[name].failures.entries()) {
    if (test.again) continue;
    const target = group.unit ? test.file : `${test.file}:${test.line}`;
    const again = await start(`again-${name}-${index + 1}`, { ...group, workers: 1 }, [target]);
    const same = again.failures.find((other) => other.title === test.title && other.project === test.project);
    test.again = same ? 'failed again' : again.passed && !again.failed ? 'passed alone' : 'could not be repeated';
    if (same) test.againError = same.error;
    save();
    report();
    say(`${name} ${index + 1}/${state.groups[name].failures.length} ${test.again}: ${test.title}`);
  }
}
report();
say(`Done. ${path.join(out, 'REPORT.md')}`);
process.exit(0);
