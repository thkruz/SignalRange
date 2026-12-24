// Paced block producer in a dedicated worker, for the hop to the DSP worker.
let dspPort = null;

// Fresh buffers at the full sample rate, paced by the clock.
async function runSynthetic(cfg) {
  const { rate, transferBytes, seconds, label } = cfg;
  const template = new Uint8Array(transferBytes);
  for (let i = 0; i < template.length; i++) template[i] = (Math.imul(i, 2654435761) >>> 24) & 0xff;
  const periodMs = (transferBytes / 2 / rate) * 1000;
  let sent = 0; let acked = 0; let maxOutstanding = 0; let latSum = 0; let latMax = 0; let dspSum = 0; let dspMax = 0; let dropped = 0; let late = 0;
  const lat = new Float32Array(1 << 18); const dms = new Float32Array(1 << 18);
  const sentAt = new Map();
  dspPort.onmessage = (ev) => {
    const { seq, ms } = ev.data; const t = sentAt.get(seq); sentAt.delete(seq);
    const l = performance.now() - t; if (acked < lat.length) { lat[acked] = l; dms[acked] = ms; }
    acked++; latSum += l; if (l > latMax) latMax = l; dspSum += ms; if (ms > dspMax) dspMax = ms;
  };
  const t0 = performance.now();
  let k = 0;
  while (performance.now() - t0 < seconds * 1000) {
    const due = t0 + k * periodMs;
    const wait = due - performance.now();
    if (wait > 1) await new Promise((r) => setTimeout(r, wait - 1));
    else if (wait < -periodMs) late++;
    else await new Promise((r) => setTimeout(r, 0));
    while (performance.now() < due) { /* spin the last fraction of a millisecond */ }
    const out = sent - acked; if (out > maxOutstanding) maxOutstanding = out;
    if (out >= 8) { dropped++; k++; continue; }
    const buf = template.slice().buffer;
    sentAt.set(sent, performance.now());
    dspPort.postMessage({ seq: sent++, buf, n: transferBytes }, [buf]);
    k++;
  }
  await new Promise((r) => setTimeout(r, 300));
  const span = (performance.now() - t0 - 300) / 1000;
  const q = (a, p) => { const s = a.subarray(0, Math.min(acked, a.length)).slice().sort(); return s[Math.floor(s.length * p)]; };
  return { label, synthetic: true, rate, transferBytes, seconds: span, periodMs, hop: { sent, acked, droppedAt8: dropped, producerLate: late, maxOutstanding,
    latencyMs: { mean: latSum / acked, p50: q(lat, 0.5), p99: q(lat, 0.99), max: latMax }, dspMs: { mean: dspSum / acked, p50: q(dms, 0.5), p99: q(dms, 0.99), max: dspMax },
    dspFractionOfRealTime: { mean: dspSum / acked / periodMs, p99: q(dms, 0.99) / periodMs } } };
}

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'port') { dspPort = m.port; return; }
    if (m.type === 'run') self.postMessage({ type: 'ran', result: await runSynthetic(m.cfg) });
  } catch (e) {
    self.postMessage({ type: 'error', error: String(e && e.stack ? e.stack : e) });
  }
};
