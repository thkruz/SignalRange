const log = (s) => { document.getElementById('log').textContent += `${s}\n`; };
const post = (name, body) => fetch(`/result?name=${name}`, { method: 'POST', body: JSON.stringify(body, null, 1) });
const params = new URLSearchParams(location.search);
const plan = params.get('plan') ?? 'sweep';
const RATE = Number(params.get('rate') ?? 8e6);
const io = new Worker('io-worker.js');
const dspKind = params.get('dsp') ?? 'js';
const dsp = dspKind === 'js' ? new Worker('dsp-worker.js') : new Worker('dist/dsp-wasm-worker.js', { type: 'module' });
const dspReady = dspKind === 'js' ? Promise.resolve({ type: 'ready', variant: 'js' }) : new Promise((resolve) => { dsp.onmessage = (ev) => resolve(ev.data); dsp.postMessage({ type: 'init', variant: dspKind, rate: RATE, scene: params.get('scene') ?? 'both' }); });
const ch = new MessageChannel();
io.postMessage({ type: 'port', port: ch.port1 }, [ch.port1]);
dsp.postMessage({ type: 'port', port: ch.port2 }, [ch.port2]);
const call = (msg) => new Promise((resolve, reject) => {
  io.onmessage = (ev) => (ev.data.type === 'error' ? reject(new Error(ev.data.error)) : resolve(ev.data.result));
  io.postMessage(msg);
});

document.getElementById('go').addEventListener('click', async () => {
  const out = { plan, env: { userAgent: navigator.userAgent, brands: navigator.userAgentData?.brands, cores: navigator.hardwareConcurrency, crossOriginIsolated: self.crossOriginIsolated,
    sab: typeof SharedArrayBuffer !== 'undefined', usbInWindow: 'usb' in navigator }, runs: [] };
  try {
    out.dsp = await dspReady;
    log(JSON.stringify(out.dsp));
    if (out.dsp.type === 'error') throw new Error(out.dsp.error);
    if (plan !== 'synthetic') {
      // A radio picked once in this browser profile is remembered: only ask when there is none.
      const known = (await navigator.usb.getDevices()).find((d) => d.vendorId === 0x1d50 && d.productId === 0x6089);
      out.env.remembered = Boolean(known);
      if (!known) log('PICK THE HACKRF IN THE BROWSER DIALOG');
      const device = known ?? (await navigator.usb.requestDevice({ filters: [{ vendorId: 0x1d50, productId: 0x6089 }] }));
      out.env.chosen = device.productName;
      out.open = await call({ type: 'open' });
      log(JSON.stringify(out.open));
    }
    // Audio clock: a running context with a silent source, sampled once a second against the page clock
    const ac = new AudioContext();
    const osc = new OscillatorNode(ac); const g = new GainNode(ac, { gain: 0 });
    osc.connect(g).connect(ac.destination); osc.start(); await ac.resume();
    out.audio = { state: ac.state, sampleRate: ac.sampleRate, baseLatency: ac.baseLatency, outputLatency: ac.outputLatency, series: [] };
    const tick = setInterval(() => {
      const ts = ac.getOutputTimestamp();
      out.audio.series.push([performance.timeOrigin + performance.now(), ac.currentTime, ts.contextTime, performance.timeOrigin + ts.performanceTime]);
    }, 1000);
    const base = { rate: RATE, freq: 100e6, filter: RATE >= 8e6 ? 6e6 : 1.75e6 };
    const runs = [];
    if (plan === 'sweep') {
      for (const transferBytes of [16384, 262144]) for (const depth of [1, 2, 4, 8]) runs.push({ ...base, transferBytes, depth, seconds: 15, hop: false, label: `sweep ${transferBytes}x${depth}` });
      runs.push({ ...base, transferBytes: 262144, depth: 4, seconds: 30, hop: true, label: 'hop 262144x4' });
    } else if (plan === 'matrix') {
      // Controlled experiments on the firmware overrun: one thing varied per group, everything else fixed
      const T = Number(params.get('seconds') ?? 240);
      const cell = (label, over) => ({ ...base, transferBytes: 262144, depth: 4, seconds: T, hop: false, pollMs: 250, label, ...over });
      const all = {
        size: [16384, 65536, 262144, 1048576, 4194304].map((b) => cell(`size ${b}x4`, { transferBytes: b })),
        depth: [1, 2, 8, 16].map((d) => cell(`depth 262144x${d}`, { depth: d })),
        small: [1, 2, 4, 8, 16, 32].map((d) => cell(`small 16384x${d}`, { transferBytes: 16384, depth: d })),
        alloc: [cell('alloc 16384x4 +0', { transferBytes: 16384 }), cell('alloc 16384x4 +64MB/s garbage', { transferBytes: 16384, garbageMbPerS: 64 }), cell('alloc 16384x4 +256MB/s garbage', { transferBytes: 16384, garbageMbPerS: 256 })],
        sched: [cell('sched 16384x4 dsp hop', { transferBytes: 16384, hop: true }), cell('sched 16384x4 hogs', { transferBytes: 16384, hogs: 12 }), cell('sched 262144x4 dsp hop + hogs', { hop: true, hogs: 12 })],
        start: [cell('start mode-first', { seconds: 10 }), cell('start reads-first', { seconds: 10, loopsFirst: true }), cell('start mode-first b', { seconds: 10 }), cell('start reads-first b', { seconds: 10, loopsFirst: true })],
        big: [cell('big 1048576x4 dsp hop', { transferBytes: 1048576, hop: true })],
        long: [cell('long 524288x4 dsp hop', { transferBytes: 524288, hop: true }), cell('long 1048576x4 dsp hop', { transferBytes: 1048576, hop: true })],
        poll: [cell('poll 1000ms', { pollMs: 1000 }), cell('poll 50ms', { pollMs: 50 })],
      };
      for (const g of (params.get('groups') ?? 'size').split(',')) runs.push(...all[g]);
    } else if (plan === 'synthetic') {
      runs.push({ ...base, synthetic: true, transferBytes: Number(params.get('bytes') ?? 262144), seconds: Number(params.get('seconds') ?? 30), label: `synthetic ${dspKind} ${params.get('scene') ?? 'both'}` });
    } else {
      runs.push({ ...base, transferBytes: Number(params.get('bytes') ?? 262144), depth: Number(params.get('depth') ?? 4), seconds: Number(params.get('seconds') ?? 600), hop: true, label: 'sustained' });
    }
    for (const cfg of runs) {
      log(`run ${cfg.label}`);
      // Competing load: busy workers on every core
      const hogs = Array.from({ length: cfg.hogs ?? 0 }, () => new Worker(URL.createObjectURL(new Blob(['let x = 0; for (;;) x = Math.sqrt(x + 1);'], { type: 'text/javascript' }))));
      const r = await call({ type: 'run', cfg });
      for (const h of hogs) h.terminate();
      r.cfg = { transferBytes: cfg.transferBytes, depth: cfg.depth, hop: cfg.hop, hogs: cfg.hogs ?? 0, garbageMbPerS: cfg.garbageMbPerS ?? 0, pollMs: cfg.pollMs ?? 1000, loopsFirst: Boolean(cfg.loopsFirst) };
      out.runs.push(r);
      log(JSON.stringify({ sps: r.samplesPerSecond, gap: r.gapMs, fw: r.firmware, st: r.statuses, err: r.error }));
    }
    clearInterval(tick);
    await call({ type: 'close' }).catch(() => undefined);
  } catch (e) {
    out.error = String(e && e.stack ? e.stack : e);
    log(out.error);
  }
  await post(params.get('name') ?? plan, out);
  log('DONE');
  document.title = 'DONE';
});
