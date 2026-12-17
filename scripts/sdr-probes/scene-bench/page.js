// Runs the three benchmark modes in a dedicated worker and posts the raw samples to the server.
const log = (s) => { document.getElementById('log').textContent = `${s}\n${document.getElementById('log').textContent}`.slice(0, 2000); };
const q = new URLSearchParams(location.search);
const blocks = Number(q.get('blocks') ?? 3700);
const warmup = Number(q.get('warmup') ?? 305);
const rep = q.get('rep') ?? '1';
const mode = q.get('mode') ?? 'scene';
const w = new Worker('dist/worker.js', { type: 'module' });
const next = () => new Promise((resolve, reject) => {
  w.onmessage = (ev) => {
    if (ev.data.type === 'progress') log(ev.data.s);
    else if (ev.data.type === 'error') reject(new Error(ev.data.error));
    else resolve(ev.data);
  };
});
try {
  let p = next();
  w.postMessage({ type: 'init' });
  const ready = await p;
  const out = { rep, env: { userAgent: navigator.userAgent, cores: navigator.hardwareConcurrency, crossOriginIsolated: ready.crossOriginIsolated, visibility: document.visibilityState }, results: [] };
  if (mode === 'fft-only') {
    p = next();
    w.postMessage({ type: 'run-fft-only', cfg: { blocks, warmupBlocks: warmup } });
    out.results.push((await p).result);
    out.visibilityAfter = document.visibilityState;
  } else {
    for (const m of ['today-wfm', 'today-nfm', 'scene']) {
      p = next();
      w.postMessage({ type: 'run', cfg: { mode: m, blocks, warmupBlocks: warmup } });
      out.results.push((await p).result);
      out.visibilityAfter = document.visibilityState;
    }
  }
  await fetch(`/result?name=${mode === 'fft-only' ? 'fftonly' : 'rep'}${rep}`, { method: 'POST', body: JSON.stringify(out) });
  document.title = 'DONE';
} catch (e) {
  log(String(e));
  document.title = 'FAILED';
}
