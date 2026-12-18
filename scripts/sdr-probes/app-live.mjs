// Runs the real application's wideband receiver engine against the live HackRF and records what its own diagnostics say.
// The app is reached through a small proxy on the probe origin (127.0.0.1:3311), because the browser profile used by
// the probes remembers the radio for that origin: no device chooser, so the run needs nobody at the keyboard.
// Needs the dev server on port 3000. Receive only.
//
//   node scripts/sdr-probes/app-live.mjs --seconds 600 [--cycles 3] [--name app-sustained] [--source hackrf|test] [--radio hackrf|rtlsdr] [--serial 001..004]
//   --radio rtlsdr picks an RTL-SDR family radio; --serial chooses one tuner of a KerberosSDR by USB serial. A radio
//   already allowed in the probe's browser profile is returned without the chooser; otherwise the chooser opens once.
// Optional phases, all off by default (run after the engine has started, before the sustained run, which then lasts --seconds; use --seconds 5 for a short one, 0 exits before the phases):
//   --gains (HackRF: LNA and VGA sliders; RTL-SDR: tuner-gain select, picked from what the panel shows)  --squelch [--squelch-level N] [--empty-mhz MHZ]  --audio-file PATH (needs --hybrid MHZ)  --step-check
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
const radio = arg('radio', 'hackrf');
const serial = arg('serial', '');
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
  out.radio = radio;
  out.serial = serial;
  if (serial || arg('index', '')) {
    // Harness only: answer the USB chooser with the already-allowed device of this serial, so no click is needed
    await page.addInitScript(
      ({ wantSerial, wantRadio, wantIndex }) => {
        const ids = { rtlsdr: [[0x0bda, 0x2838], [0x0bda, 0x2832]], hackrf: [[0x1d50, 0x6089]] }[wantRadio] ?? [];
        const original = navigator.usb.requestDevice.bind(navigator.usb);
        navigator.usb.requestDevice = async (o) => {
          // Brave replaces USB serial numbers with random text, so a serial may never match: --index picks the Nth allowed radio instead
          const allowed = (await navigator.usb.getDevices()).filter((d) => ids.some(([v, p]) => d.vendorId === v && d.productId === p));
          const known = allowed.find((d) => d.serialNumber === wantSerial) ?? (wantIndex >= 0 ? allowed[wantIndex] : undefined);
          return known ?? original(o);
        };
      },
      { wantSerial: serial, wantRadio: radio, wantIndex: Number(arg('index', '-1')) }
    );
  }
  // --record-audio N: tap whatever the page sends to the speakers and keep N seconds of it (harness only)
  const recordSeconds = Number(arg('record-audio', '0'));
  if (recordSeconds > 0) {
    await page.addInitScript(() => {
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function patched(...a) {
        // Real-time contexts only: audio-decode.ts renders files through an OfflineAudioContext, which has no createMediaStreamDestination
        if (a[0] instanceof AudioDestinationNode && !(a[0].context instanceof OfflineAudioContext) && !a[0].context.__tap) {
          const ctx = a[0].context;
          ctx.__tap = ctx.createMediaStreamDestination();
          window.__taps = [...(window.__taps ?? []), ctx.__tap];
        }
        if (a[0] instanceof AudioDestinationNode && a[0].context.__tap) connect.call(this, a[0].context.__tap);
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
  // What the extra phases below record besides read(): the app's own numbers line, the gains and overload figure from the
  // engine element, and the counters that say whether anything retuned, ran dry or restarted during a step.
  const readExtra = () =>
    page.evaluate(() => {
      const d = document.getElementById('ham-engine')?.dataset ?? {};
      const text = (sel) => document.querySelector(sel)?.textContent ?? '';
      const numbers = text('.sdr-live-numbers');
      return {
        lnaDb: Number(d.lnaGainDb),
        vgaDb: Number(d.vgaGainDb),
        overload: d.overload,
        fullScalePct: Number(d.fullScalePct),
        retunes: Number(d.retunes),
        recentres: Number(d.recentres),
        recoveries: Number(d.recoveries),
        underruns: Number(d.audioUnderruns),
        overruns: Number(d.audioOverruns),
        hardwareOverruns: Number(d.hardwareOverruns),
        state: d.state,
        channelDbfs: Number(d.channelDbfs),
        level: text('[data-testid="ham-sdr-sdr-level"]'),
        numbers,
        aboveNoiseDb: Number(/(\d+) dB above noise/u.exec(numbers)?.[1] ?? Number.NaN),
        noiseEstimated: numbers.includes('(est.)'),
        squelch: /squelch (open|closed)/u.exec(numbers)?.[1] ?? null,
        audioStatus: text('[data-testid="ham-sdr-sdr-audio"]'),
        tunedHz: Number(document.querySelector('[data-testid="ham-spectrum-sdr-canvas"]')?.dataset.tunedHz),
      };
    });
  const fastTune = async (mhz) => {
    await page.getByTestId('ham-sdr-sdr-freq-input').fill(mhz);
    await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  };
  // --gains, RTL-SDR: the engine panel shows the tuner-gain select (ham-engine-tuner-gain) instead of the LNA and VGA
  // sliders, and only when the running radio is an RTL-SDR. Steps the select through the first, middle and last numeric
  // table value, and records the gain the panel shows (select value and the "Receive gain (as sent)" row) and the channel
  // level after each. The starting choice comes back at the end. Needs a real RTL-SDR.
  const tunerGainSelect = page.getByTestId('ham-engine-tuner-gain');
  const gainsRtl = process.argv.includes('--gains') && (await tunerGainSelect.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false));
  if (gainsRtl) {
    const readTuner = async () => ({
      ...(await readExtra()),
      selectValue: await tunerGainSelect.inputValue(),
      shownGain: await page.evaluate(() => /Receive gain \(as sent\)[^T]{0,20}(Tuner gain (?:automatic|[0-9.]+ dB))/u.exec(document.getElementById('ham-engine')?.textContent ?? '')?.[1] ?? null),
    });
    const gains = { radioKind: 'rtlsdr', start: await readTuner(), steps: [] };
    const settleS = Number(arg('gains-settle', '4'));
    try {
      const values = (await tunerGainSelect.locator('option').evaluateAll((o) => o.map((x) => x.value))).filter((v) => v !== 'auto');
      const picks = [...new Set([values[0], values[Math.floor(values.length / 2)], values.at(-1)])];
      for (const v of picks) {
        const before = await readTuner();
        await tunerGainSelect.selectOption(v);
        await page.waitForTimeout(settleS * 1000);
        const after = await readTuner();
        const row = {
          askedDb: Number(v),
          selectValue: after.selectValue,
          shownGain: after.shownGain,
          channelDbfs: after.channelDbfs,
          aboveNoiseDb: after.aboveNoiseDb,
          noiseEstimated: after.noiseEstimated,
          level: after.level,
          overload: after.overload,
          fullScalePct: after.fullScalePct,
          retunes: after.retunes - before.retunes,
          underruns: after.underruns - before.underruns,
          overruns: after.overruns - before.overruns,
          hardwareOverruns: after.hardwareOverruns - before.hardwareOverruns,
          restarts: after.recoveries - before.recoveries,
          state: after.state,
        };
        gains.steps.push(row);
        console.log(`gains tuner ${v}: select ${row.selectValue}, panel "${row.shownGain}", ${row.channelDbfs} dBFS, ${row.aboveNoiseDb} dB above noise, overload ${row.overload} (${row.fullScalePct}%), underruns ${row.underruns}, overruns ${row.overruns}, restarts ${row.restarts}`);
      }
    } catch (e) {
      gains.error = String(e?.message ?? e).slice(0, 300);
      console.log(`gains phase stopped: ${gains.error}`);
    } finally {
      await tunerGainSelect.selectOption(gains.start.selectValue, { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(2000);
      gains.end = await readTuner();
      gains.restored = gains.end.selectValue === gains.start.selectValue;
      out.gains = gains;
      console.log(`gains restored: ${gains.restored} (tuner gain ${gains.end.selectValue})`);
    }
  }
  // --gains, HackRF: LNA through 0, 16, 32 and VGA through 10, 20, 30 with the two receive-gain sliders of the engine panel, and
  // nothing else. Needs a real HackRF (the sliders are hidden for the test signal). The starting gains come back at the end.
  if (process.argv.includes('--gains') && !gainsRtl) {
    const lna = page.getByTestId('ham-engine-gain-lna');
    const vga = page.getByTestId('ham-engine-gain-vga');
    const gains = { start: await readExtra(), steps: [] };
    const settleS = Number(arg('gains-settle', '4'));
    const setOne = async (which, db) => {
      const before = await readExtra();
      await (which === 'lna' ? lna : vga).fill(String(db));
      await page.waitForTimeout(settleS * 1000);
      const after = await readExtra();
      const row = {
        control: which,
        askedDb: db,
        reportedLnaDb: after.lnaDb,
        reportedVgaDb: after.vgaDb,
        channelDbfs: after.channelDbfs,
        aboveNoiseDb: after.aboveNoiseDb,
        noiseEstimated: after.noiseEstimated,
        level: after.level,
        overload: after.overload,
        fullScalePct: after.fullScalePct,
        retunes: after.retunes - before.retunes,
        recentres: after.recentres - before.recentres,
        underruns: after.underruns - before.underruns,
        overruns: after.overruns - before.overruns,
        hardwareOverruns: after.hardwareOverruns - before.hardwareOverruns,
        restarts: after.recoveries - before.recoveries,
        state: after.state,
      };
      gains.steps.push(row);
      console.log(`gains ${which} ${db}: reported LNA ${row.reportedLnaDb} VGA ${row.reportedVgaDb}, ${row.channelDbfs} dBFS, ${row.aboveNoiseDb} dB above noise, overload ${row.overload} (${row.fullScalePct}%), retunes ${row.retunes}, underruns ${row.underruns}, overruns ${row.overruns}, restarts ${row.restarts}`);
    };
    try {
      await lna.waitFor({ state: 'visible', timeout: 10000 });
      for (const db of [0, 16, 32]) await setOne('lna', db);
      await lna.fill(String(gains.start.lnaDb));
      await page.waitForTimeout(1000);
      for (const db of [10, 20, 30]) await setOne('vga', db);
    } catch (e) {
      gains.error = String(e?.message ?? e).slice(0, 300);
      console.log(`gains phase stopped: ${gains.error}`);
    } finally {
      // Back to the gains the run started with, whatever happened above
      await lna.fill(String(gains.start.lnaDb), { timeout: 3000 }).catch(() => {});
      await vga.fill(String(gains.start.vgaDb), { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(2000);
      gains.end = await readExtra();
      gains.restored = gains.end.lnaDb === gains.start.lnaDb && gains.end.vgaDb === gains.start.vgaDb;
      out.gains = gains;
      console.log(`gains restored: ${gains.restored} (LNA ${gains.end.lnaDb}, VGA ${gains.end.vgaDb})`);
    }
  }
  // --squelch [--squelch-level N] [--empty-mhz MHZ]: squelch to a mid value (default 4 = 8 dB above the channel noise),
  // record its state on the tuned station and on the empty frequency, and the audio underruns across both.
  if (process.argv.includes('--squelch')) {
    const level = arg('squelch-level', '4');
    const stationMhz = arg('mhz', '100.00');
    const emptyMhz = arg('empty-mhz', '');
    const slider = page.getByTestId('ham-sdr-sdr-squelch');
    const sq = { level: Number(level), stationMhz, emptyMhz: emptyMhz || null };
    const begin = await readExtra();
    sq.startSlider = Number(await slider.inputValue());
    try {
      await fastTune(stationMhz);
      await page.waitForTimeout(3000);
      sq.openSlider0 = await readExtra();
      await slider.fill(level);
      await page.waitForTimeout(4000);
      sq.station = await readExtra();
      console.log(`squelch ${level} on ${stationMhz}: ${sq.station.squelch}, ${sq.station.aboveNoiseDb} dB above noise, ${sq.station.channelDbfs} dBFS`);
      if (emptyMhz) {
        await fastTune(emptyMhz);
        await page.waitForTimeout(4000);
        sq.empty = await readExtra();
        console.log(`squelch ${level} on ${emptyMhz}: ${sq.empty.squelch}, ${sq.empty.aboveNoiseDb} dB above noise, ${sq.empty.channelDbfs} dBFS`);
        await fastTune(stationMhz);
        await page.waitForTimeout(3000);
        sq.stationAgain = await readExtra();
      } else console.log('squelch: no --empty-mhz given, empty-frequency state not recorded');
    } finally {
      await slider.fill(String(sq.startSlider), { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const end = await readExtra();
      sq.underrunsAcross = end.underruns - begin.underruns;
      sq.overrunsAcross = end.overruns - begin.overruns;
      sq.retunesAcross = end.retunes - begin.retunes;
      out.squelch = sq;
      console.log(`squelch: underruns across the phase ${sq.underrunsAcross}, overruns ${sq.overrunsAcross}`);
    }
  }
  // --audio-file PATH (with --hybrid): Load audio into the simulated station through the app's own control (file chooser),
  // and record the scene status the engine panel gives for it.
  if (arg('audio-file', '')) {
    const file = arg('audio-file', '');
    if (!arg('hybrid', '')) {
      out.audioFile = { skipped: '--audio-file needs --hybrid (the simulated station must exist)' };
      console.log(out.audioFile.skipped);
    } else {
      const chooser = page.waitForEvent('filechooser', { timeout: 10000 });
      await page.getByTestId('ham-engine-scene-audio-load').click();
      await (await chooser).setFiles(file);
      await page.waitForFunction(() => document.getElementById('ham-engine')?.dataset.sceneAudio, null, { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(4000);
      out.audioFile = await page.evaluate(() => {
        const d = document.getElementById('ham-engine')?.dataset ?? {};
        const rows = {};
        const kids = [...(document.getElementById('ham-engine-detail')?.children ?? [])];
        for (let i = 0; i + 1 < kids.length; i += 2) rows[kids[i].textContent] = kids[i + 1].textContent;
        return {
          sceneAudio: d.sceneAudio,
          sceneSim: d.sceneSim,
          sceneSimHz: d.sceneSimHz,
          note: document.querySelector('[data-testid="ham-engine-scene-audio-note"]')?.textContent ?? '',
          onTheAir: rows['On the air'] ?? null,
          clearVisible: !document.querySelector('[data-testid="ham-engine-scene-audio-clear"]')?.hidden,
          underruns: Number(d.audioUnderruns),
        };
      });
      console.log(`audio file: scene audio "${out.audioFile.sceneAudio}", ${out.audioFile.onTheAir}; note "${out.audioFile.note}"`);
    }
  }
  // --step-check: a 100 kHz tuning step, then the right arrow three times on the display; the tuned frequency after each.
  if (process.argv.includes('--step-check')) {
    const stepSel = page.getByTestId('ham-sdr-sdr-step');
    const canvas = page.getByTestId('ham-spectrum-sdr-canvas');
    const sc = { stepHz: 100000, start: (await readExtra()).tunedHz, after: [] };
    try {
      await stepSel.selectOption('100000');
      await canvas.focus();
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(1500);
        const hz = (await readExtra()).tunedHz;
        sc.after.push(hz);
        console.log(`step-check press ${i + 1}: ${hz} Hz`);
      }
      sc.deltas = sc.after.map((hz, i) => hz - (i === 0 ? sc.start : sc.after[i - 1]));
    } finally {
      await stepSel.selectOption('auto').catch(() => {});
      await fastTune(arg('mhz', '100.00'));
      await page.waitForTimeout(1500);
      out.stepCheck = sc;
    }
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
