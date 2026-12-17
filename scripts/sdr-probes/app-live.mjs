// Runs the real application's wideband receiver engine against the live HackRF and records what its own diagnostics say.
// The app is reached through a small proxy on the probe origin (127.0.0.1:3311), because the browser profile used by
// the probes remembers the radio for that origin: no device chooser, so the run needs nobody at the keyboard.
// Needs the dev server on port 3000. Receive only.
//
//   node scripts/sdr-probes/app-live.mjs --seconds 600 [--cycles 3] [--name app-sustained] [--source hackrf|test]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const seconds = Number(arg('seconds', '600'));
const query = arg('query', '');
const cycles = Number(arg('cycles', '0'));
const name = arg('name', 'app-live');
const source = arg('source', 'hackrf');
const outDir = arg('out', 'C:/code/tmp/sdr-probes');
const port = Number(arg('port', '3311'));
const upstream = Number(arg('upstream', '3000'));
mkdirSync(outDir, { recursive: true });

const proxy = createServer((req, res) => {
  const up = request({ host: '127.0.0.1', port: upstream, path: req.url, method: req.method, headers: { ...req.headers, host: `localhost:${upstream}` } }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => res.writeHead(502).end());
  req.pipe(up);
});
await new Promise((r) => proxy.listen(port, '127.0.0.1', r));

const context = await chromium.launchPersistentContext(`${outDir}/profile-brave`, {
  executablePath: 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  headless: false,
  viewport: { width: 1366, height: 768 },
  // The window may sit behind others on the desk: keep the page drawing and its timers running anyway
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
});
const out = { name, source, seconds, cycles: [], samples: [], startedAt: new Date().toISOString() };
let code = 1;
try {
  const page = context.pages()[0] ?? (await context.newPage());
  // The saved profile restores the last run's tabs: close them so they do not pile up
  for (const p of context.pages()) if (p !== page) await p.close();
  out.browser = context.browser()?.version();
  await page.goto(`http://127.0.0.1:${port}/experiment${query ? `?${query}` : ''}`);
  await page.getByLabel('Experiment code').fill('PDKW4');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await page.getByTestId('ham-bench-dev-laptop').waitFor({ timeout: 60000 });
  await page.getByTestId('ham-bench-dev-laptop').dblclick();
  await page.getByRole('button', { name: 'Open SkyWatcher SDR' }).click();
  await page.getByTestId('ham-sdr-sdr-freq-input').fill(arg('mhz', '100.00'));
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  const engine = page.getByTestId('ham-engine');
  const read = () =>
    page.evaluate(() => {
      const e = document.getElementById('ham-engine');
      const c = document.querySelector('[data-testid="ham-spectrum-sdr-canvas"]');
      const detail = {};
      const kids = [...(document.getElementById('ham-engine-detail')?.children ?? [])];
      for (let i = 0; i + 1 < kids.length; i += 2) detail[kids[i].textContent] = kids[i + 1].textContent;
      return {
        state: e?.dataset.state,
        verdict: e?.dataset.verdict,
        engineFps: Number(e?.dataset.fps),
        longTasks: Number(e?.dataset.longTasks),
        recoveries: Number(e?.dataset.recoveries),
        canvasFps: Number(c?.dataset.fps),
        peakHz: Number(c?.dataset.measuredPeakHz),
        status: document.getElementById('ham-engine-status')?.textContent,
        headline: document.getElementById('ham-engine-verdict')?.textContent,
        detail,
      };
    });
  const startButton = source === 'hackrf' ? 'ham-engine-start' : 'ham-engine-test';
  const startAndWait = async () => {
    const t0 = Date.now();
    await page.getByTestId(startButton).click();
    await page.waitForFunction(() => ['running', 'error'].includes(document.getElementById('ham-engine')?.dataset.state ?? ''), null, { timeout: 30000 });
    const s = await read();
    if (s.state !== 'running') throw new Error(`engine did not start: ${s.status}`);
    return Date.now() - t0;
  };
  const stopAndWait = async () => {
    const t0 = Date.now();
    await page.getByTestId('ham-engine-stop').click();
    await page.waitForFunction(() => document.getElementById('ham-engine')?.dataset.state === 'idle', null, { timeout: 30000 });
    return Date.now() - t0;
  };

  // Connect, disconnect, reconnect
  for (let i = 0; i < cycles; i++) {
    const startMs = await startAndWait();
    await page.waitForTimeout(6000);
    const running = await read();
    const stopMs = await stopAndWait();
    const stopped = await read();
    out.cycles.push({ startMs, stopMs, fps: running.engineFps, verdictRunning: running.verdict, verdictStopped: stopped.verdict, headline: stopped.headline, detail: stopped.detail });
    console.log(`cycle ${i + 1}: start ${startMs} ms, stop ${stopMs} ms, ${running.engineFps} fps, stopped verdict ${stopped.verdict}`);
  }

  // Physical unplug: somebody pulls the USB cable and puts it back. Receive restarts by itself.
  const unplug = Number(arg('unplug', '0'));
  if (unplug > 0) {
    await startAndWait();
    await page.waitForTimeout(5000);
    console.log(`UNPLUG NOW: waiting up to ${unplug} s for the radio to go away`);
    const u = { before: await read() };
    let t = Date.now();
    await page.waitForFunction(() => document.getElementById('ham-engine')?.dataset.state === 'lost', null, { timeout: unplug * 1000, polling: 50 });
    u.noticedAt = new Date().toISOString();
    u.lost = await read();
    console.log(`radio gone: "${u.lost.status}". PLUG IT BACK IN: waiting up to ${unplug} s`);
    t = Date.now();
    await page.waitForFunction(() => document.getElementById('ham-engine')?.dataset.state === 'running', null, { timeout: unplug * 1000, polling: 50 });
    u.lostForMs = Date.now() - t;
    await page.waitForTimeout(10000);
    u.recovered = await read();
    u.stopMs = await stopAndWait();
    u.final = await read();
    out.unplug = u;
    console.log(`recovered after ${u.lostForMs} ms, ${u.recovered.engineFps} fps, recoveries ${u.recovered.recoveries}, verdict ${u.recovered.verdict} -> ${u.final.verdict}: ${u.final.headline}`);
  }

  // Sustained run
  if (seconds <= 0) {
    code = 0;
    throw new Error('done');
  }
  out.startMs = await startAndWait();
  // Long main-thread tasks, measured independently of the engine's own count, after a short settle
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    window.__longTasks = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__longTasks.push(Math.round(e.duration));
    }).observe({ entryTypes: ['longtask'] });
  });
  const t0 = Date.now();
  while (Date.now() - t0 < seconds * 1000) {
    await page.waitForTimeout(1000);
    const s = await read();
    out.samples.push({ t: Math.round((Date.now() - t0) / 1000), state: s.state, verdict: s.verdict, engineFps: s.engineFps, canvasFps: s.canvasFps, longTasks: s.longTasks, recoveries: s.recoveries });
    if (s.state !== 'running' && s.state !== 'lost') throw new Error(`engine left the running state: ${s.state} ${s.status}`);
  }
  out.lastRunning = await read();
  out.longTasksMs = await page.evaluate(() => window.__longTasks);
  out.stopMs = await stopAndWait();
  out.final = await read();
  const fps = out.samples.filter((s) => s.state === 'running').map((s) => s.engineFps);
  const cfps = out.samples.filter((s) => s.state === 'running').map((s) => s.canvasFps).filter((x) => x > 0);
  out.summary = {
    seconds: out.samples.length,
    engineFpsMin: Math.min(...fps.slice(2)),
    engineFpsMean: fps.reduce((a, b) => a + b, 0) / fps.length,
    canvasFpsMin: Math.min(...cfps.slice(2)),
    canvasFpsMean: cfps.reduce((a, b) => a + b, 0) / Math.max(1, cfps.length),
    longTasks: out.longTasksMs.length,
    longestTaskMs: Math.max(0, ...out.longTasksMs),
    verdictWhileRunning: out.lastRunning.verdict,
    verdictAfterStop: out.final.verdict,
    headline: out.final.headline,
    detailWhileRunning: out.lastRunning.detail,
    detailAfterStop: out.final.detail,
  };
  console.log(JSON.stringify(out.summary, null, 1));
  code = 0;
} catch (e) {
  if (code !== 0) {
    out.error = String(e && e.stack ? e.stack : e).slice(0, 800);
    console.error('FAILED', out.error);
  }
} finally {
  writeFileSync(`${outDir}/${name}.json`, JSON.stringify(out, null, 1));
  await context.close();
  proxy.close();
}
process.exit(code);
