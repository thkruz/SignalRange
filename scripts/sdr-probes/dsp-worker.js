// Stand-in DSP stage for the transfer hop: reads every sample once (int8 -> float, power sum) so the buffer is really
// touched in this thread, then acknowledges. The buffer is dropped here (WebUSB allocates a new one per transfer).
let port = null;
const scratch = new Float32Array(1 << 19);
self.onmessage = (ev) => {
  if (ev.data.type !== 'port') return;
  port = ev.data.port;
  port.onmessage = (e) => {
    const t0 = performance.now();
    const { seq, buf, n } = e.data;
    const x = new Int8Array(buf, 0, n);
    let acc = 0;
    const m = Math.min(n, scratch.length);
    for (let i = 0; i < m; i++) { const v = x[i] * (1 / 128); scratch[i] = v; acc += v * v; }
    port.postMessage({ seq, ms: performance.now() - t0, acc });
  };
};
