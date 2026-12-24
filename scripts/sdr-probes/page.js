const log = (s) => { document.getElementById('log').textContent += `${s}\n`; };
const post = (name, body) => fetch(`/result?name=${name}`, { method: 'POST', body: JSON.stringify(body, null, 1) });
const params = new URLSearchParams(location.search);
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
  const out = { env: { userAgent: navigator.userAgent, brands: navigator.userAgentData?.brands, cores: navigator.hardwareConcurrency, crossOriginIsolated: self.crossOriginIsolated,
    sab: typeof SharedArrayBuffer !== 'undefined' }, runs: [] };
  try {
    out.dsp = await dspReady;
    log(JSON.stringify(out.dsp));
    if (out.dsp.type === 'error') throw new Error(out.dsp.error);
    // Audio clock: a running context with a silent source, sampled once a second against the page clock
    const ac = new AudioContext();
    const osc = new OscillatorNode(ac); const g = new GainNode(ac, { gain: 0 });
    osc.connect(g).connect(ac.destination); osc.start(); await ac.resume();
    out.audio = { state: ac.state, sampleRate: ac.sampleRate, baseLatency: ac.baseLatency, outputLatency: ac.outputLatency, series: [] };
    const tick = setInterval(() => {
      const ts = ac.getOutputTimestamp();
      out.audio.series.push([performance.timeOrigin + performance.now(), ac.currentTime, ts.contextTime, performance.timeOrigin + ts.performanceTime]);
    }, 1000);
    const runs = [{ rate: RATE, transferBytes: Number(params.get('bytes') ?? 262144), seconds: Number(params.get('seconds') ?? 30), label: `synthetic ${dspKind} ${params.get('scene') ?? 'both'}` }];
    for (const cfg of runs) {
      log(`run ${cfg.label}`);
      const r = await call({ type: 'run', cfg });
      out.runs.push(r);
      log(JSON.stringify(r.hop));
    }
    clearInterval(tick);
  } catch (e) {
    out.error = String(e && e.stack ? e.stack : e);
    log(out.error);
  }
  await post(params.get('name') ?? 'synthetic', out);
  log('DONE');
  document.title = 'DONE';
});
