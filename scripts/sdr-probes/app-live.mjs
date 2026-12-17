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
  args: process.argv.includes('--plain')
    ? ['--autoplay-policy=no-user-gesture-required']
    : ['--autoplay-policy=no-user-gesture-required', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
});
const out = { name, source, seconds, cycles: [], samples: [], startedAt: new Date().toISOString() };
let code = 1;
try {
  const page = context.pages()[0] ?? (await context.newPage());
  // The saved profile restores the last run's tabs: close them so they do not pile up
  for (const p of context.pages()) if (p !== page) await p.close();
  out.browser = context.browser()?.version();
  // --record-audio N: tap whatever the page sends to the speakers and keep N seconds of it (harness only)
  const recordSeconds = Number(arg('record-audio', '0'));
  if (recordSeconds > 0) {
    await page.addInitScript(() => {
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function patched(...a) {
        if (a[0] instanceof AudioDestinationNode && !a[0].context.__tap) {
          const ctx = a[0].context;
          ctx.__tap = ctx.createMediaStreamDestination();
          window.__taps = [...(window.__taps ?? []), ctx.__tap];
        }
        if (a[0] instanceof AudioDestinationNode) connect.call(this, a[0].context.__tap);
        return connect.apply(this, a);
      };
      window.__record = (ms) =>
        new Promise((resolve) => {
          const tap = window.__taps?.at(-1);
          if (!tap) return resolve(null);
          const rec = new MediaRecorder(tap.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 });
          const parts = [];
          rec.ondataavailable = (e) => parts.push(e.data);
          rec.onstop = async () => {
            const b = new Uint8Array(await new Blob(parts).arrayBuffer());
            let bin = '';
            for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192));
            resolve(btoa(bin));
          };
          rec.start();
          setTimeout(() => rec.stop(), ms);
        });
    });
  }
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
        audio: {
          state: e?.dataset.audioState,
          underruns: Number(e?.dataset.audioUnderruns),
          overruns: Number(e?.dataset.audioOverruns),
          dropped: Number(e?.dataset.audioDropped),
          occMs: Number(e?.dataset.audioOccupancyMs),
          occMinMs: Number(e?.dataset.audioOccMinMs),
          occMaxMs: Number(e?.dataset.audioOccMaxMs),
          ppm: Number(e?.dataset.audioPpm),
          frames: Number(e?.dataset.audioFrames),
          silentFrames: Number(e?.dataset.audioSilentFrames),
          latencyMs: Number(e?.dataset.latencyMs),
          hostLatencyMs: Number(e?.dataset.hostLatencyMs),
          sourceGapMs: Number(e?.dataset.audioSourceGapMs),
          arrivalGapMs: Number(e?.dataset.audioArrivalGapMs),
        },
        channel: e?.dataset.channel,
        channelDbfs: Number(e?.dataset.channelDbfs),
        applicationLoss: e?.dataset.applicationLoss,
        breaks: e?.dataset.breaks ? JSON.parse(e.dataset.breaks) : null,
        cost: e?.dataset.cost ? JSON.parse(e.dataset.cost) : null,
        hidden: document.hidden,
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
  // --scan: step the receiver across the FM broadcast band and record the power in each 200 kHz channel
  if (process.argv.includes('--scan')) {
    out.scan = [];
    for (let k = 881; k <= 1079; k += 2) {
      const mhz = (k / 10).toFixed(2);
      await page.getByTestId('ham-sdr-sdr-freq-input').fill(mhz);
      await page.getByTestId('ham-sdr-sdr-freq-enter').click();
      await page.waitForTimeout(1500);
      out.scan.push({ mhz: Number(mhz), dbfs: (await read()).channelDbfs });
    }
    out.scan.sort((x, y) => y.dbfs - x.dbfs);
    console.log(`strongest: ${out.scan.slice(0, 8).map((x) => `${x.mhz} (${x.dbfs})`).join(', ')}`);
    await page.getByTestId('ham-sdr-sdr-freq-input').fill(out.scan[0].mhz.toFixed(2));
    await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  }
  if (recordSeconds > 0) {
    await page.waitForTimeout(3000);
    const b64 = await page.evaluate((ms) => window.__record(ms), recordSeconds * 1000);
    if (b64) {
      writeFileSync(`${outDir}/${name}-audio.webm`, Buffer.from(b64, 'base64'));
      console.log(`recorded ${recordSeconds} s of speaker audio to ${outDir}/${name}-audio.webm`);
    } else console.log('no audio output found to record');
  }
  // --hybrid MHZ: the Stage 2.5 proof. Puts the simulated station on MHZ, then tunes between it and the real station
  // (--mhz) with the ordinary frequency control, switching each contributor off and on alone. Records what the
  // receiver reports at each step and, with --record-audio N, N seconds of speaker audio on each station.
  if (arg('hybrid', '')) {
    const simMhz = arg('hybrid', '');
    const realMhz = arg('mhz', '100.00');
    const steps = [];
    const tune = async (mhz) => {
      await page.getByTestId('ham-sdr-sdr-freq-input').fill(mhz);
      await page.getByTestId('ham-sdr-sdr-freq-enter').click();
      await page.waitForTimeout(3000);
    };
    const note = async (step) => {
      const r = await read();
      const e = await page.evaluate(() => {
        const d = document.getElementById('ham-engine')?.dataset ?? {};
        return { radio: d.sceneRadio, sim: d.sceneSim, retunes: d.retunes, recentres: d.recentres };
      });
      const row = { step, state: r.state, channel: r.channel, dbfs: r.channelDbfs, ...e, underruns: r.audio.underruns, overruns: r.audio.overruns, appLoss: r.applicationLoss, hw: r.breaks?.['hardware-overrun'], latencyMs: r.audio.latencyMs, fps: r.engineFps, cost: r.cost?.total, compose: r.cost?.compose };
      steps.push(row);
      console.log(`hybrid ${step}: ${row.channel} ${row.dbfs} dBFS, radio ${row.radio}, sim ${row.sim}, retunes ${row.retunes}, underruns ${row.underruns}`);
    };
    const record = async (label) => {
      if (recordSeconds <= 0) return;
      const b64 = await page.evaluate((ms) => window.__record(ms), recordSeconds * 1000);
      if (b64) writeFileSync(`${outDir}/${name}-${label}.webm`, Buffer.from(b64, 'base64'));
    };
    await tune(realMhz);
    await note('real station, radio alone');
    await tune(simMhz);
    await note('simulated frequency before the station is on');
    await page.getByTestId('ham-engine-scene-sim-freq').fill(simMhz);
    await page.getByTestId('ham-engine-scene-sim-freq').press('Enter');
    await page.getByTestId('ham-engine-scene-sim').click();
    await page.waitForTimeout(3000);
    await note('simulated station on');
    await record('sim');
    await tune(realMhz);
    await note('back on the real station, both on');
    await record('real');
    await page.getByTestId('ham-engine-scene-radio').click();
    await page.waitForTimeout(3000);
    await note('real station frequency, radio contribution off');
    await tune(simMhz);
    await note('simulated station, radio contribution off');
    await record('sim-radio-off');
    await page.getByTestId('ham-engine-scene-sim').click();
    await page.waitForTimeout(3000);
    await note('simulated frequency, both off');
    await page.getByTestId('ham-engine-scene-radio').click();
    await page.getByTestId('ham-engine-scene-sim').click();
    await page.waitForTimeout(3000);
    await note('simulated station, both on again');
    await tune(realMhz);
    await note('real station, both on again');
    out.hybrid = steps;
  }
  // --span HZ --shot: pick a display span, wait, and save a picture of the spectrum panel
  if (arg('span', '')) {
    await page.getByTestId(`ham-sdr-sdr-span-${arg('span', '')}`).click();
    await page.waitForTimeout(6000);
    const c = page.getByTestId('ham-spectrum-sdr-canvas');
    await c.screenshot({ path: `${outDir}/${name}-span.png` });
    out.spanReadout = await page.evaluate(() => [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && (e.textContent ?? '').includes('RBW'))?.textContent ?? '');
    console.log(`span picture saved; ${out.spanReadout}`);
  }
  // Window phases: visible, then covered by another window, then minimised, then visible again. Needs the browser
  // started without the keep-drawing flags (--plain) to mean anything.
  const phases = arg('phases', '') ? arg('phases', '').split(',').map((p) => ({ name: p.split(':')[0], seconds: Number(p.split(':')[1]) })) : [];
  let phase = phases.length ? '' : 'visible';
  const cdp = phases.length ? await context.newCDPSession(page) : null;
  const windowId = cdp ? (await cdp.send('Browser.getWindowForTarget')).windowId : 0;
  let cover = null;
  const phaseAt = async (t) => {
    let acc = 0;
    let want = phases.length ? phases[phases.length - 1].name : 'visible';
    for (const p of phases) {
      acc += p.seconds;
      if (t < acc) {
        want = p.name;
        break;
      }
    }
    if (want === phase) return;
    phase = want;
    console.log(`t=${t}s window ${phase}`);
    if (cover) {
      await cover.close().catch(() => {});
      cover = null;
    }
    if (phase === 'minimized') {
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
    } else {
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      if (phase === 'obscured') {
        // Another window of the same browser, opened on top and maximised
        const target = await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true });
        cover = context.pages().find((p) => p !== page && p.url() === 'about:blank') ?? null;
        const cs = await context.newCDPSession(cover ?? page);
        const w = await cs.send('Browser.getWindowForTarget', cover ? {} : { targetId: target.targetId });
        await cs.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'maximized' } });
      } else {
        await page.bringToFront();
      }
    }
  };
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
    const t = Math.round((Date.now() - t0) / 1000);
    await phaseAt(t);
    const a = s.audio;
    out.samples.push({ t, phase, state: s.state, verdict: s.verdict, engineFps: s.engineFps, canvasFps: s.canvasFps, longTasks: s.longTasks, recoveries: s.recoveries, hidden: s.hidden, au: [a.state, a.underruns, a.overruns, a.occMs, a.occMinMs, a.occMaxMs, a.ppm, a.frames, a.latencyMs, a.hostLatencyMs, a.silentFrames, a.sourceGapMs, a.arrivalGapMs], dbfs: s.channelDbfs, appLoss: s.applicationLoss, hw: s.breaks?.['hardware-overrun'] ?? null });
    if (t % 60 === 0) console.log(`t=${t}s ${phase} audio ${a.state} occ ${a.occMs} ms ppm ${a.ppm} underruns ${a.underruns} gaps ${a.sourceGapMs}/${a.arrivalGapMs} ms overruns ${a.overruns} latency ${a.latencyMs} ms hw ${s.breaks?.['hardware-overrun']} appLoss ${s.applicationLoss} fps ${s.engineFps}`);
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
    audioLast: out.lastRunning.audio,
    channel: out.lastRunning.channel,
    breaks: out.lastRunning.breaks,
    cost: out.lastRunning.cost,
    applicationLoss: out.lastRunning.applicationLoss,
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
