// Phase 51 stage 0 probe: HackRF over WebUSB inside a dedicated worker. Receive only: the only transceiver modes sent are
// 0 (off) and 1 (receive); the RF amp is forced off; no antenna port power request exists here.
const REQ = { MODE: 1, RATE: 6, FILTER: 7, BOARD: 14, VERSION: 15, FREQ: 16, AMP: 17, LNA: 19, VGA: 20, M0_STATE: 41 };
const ALLOWED_OUT = new Set([REQ.MODE, REQ.RATE, REQ.FILTER, REQ.FREQ, REQ.AMP]);
const ALLOWED_IN = new Set([REQ.BOARD, REQ.VERSION, REQ.LNA, REQ.VGA, REQ.M0_STATE]);
let dev = null;
let dspPort = null;
const now = () => performance.timeOrigin + performance.now();

async function out(request, value, index, data) {
  if (!ALLOWED_OUT.has(request)) throw new Error(`request ${request} not allowed`);
  if (request === REQ.MODE && value !== 0 && value !== 1) throw new Error('receive only');
  if (request === REQ.AMP && value !== 0) throw new Error('amp stays off');
  const setup = { requestType: 'vendor', recipient: 'device', request, value, index };
  const r = await (data ? dev.controlTransferOut(setup, data) : dev.controlTransferOut(setup));
  if (r.status !== 'ok') throw new Error(`control out ${request}: ${r.status}`);
}
async function inn(request, value, index, length) {
  if (!ALLOWED_IN.has(request)) throw new Error(`request ${request} not allowed`);
  const r = await dev.controlTransferIn({ requestType: 'vendor', recipient: 'device', request, value, index }, length);
  if (r.status !== 'ok' || !r.data) throw new Error(`control in ${request}: ${r.status}`);
  return r.data;
}
async function m0() {
  const d = await inn(REQ.M0_STATE, 0, 0, 40);
  if (d.byteLength < 40) return { bytes: d.byteLength };
  return {
    at: now(), requestedMode: d.getUint16(0, true), requestFlag: d.getUint16(2, true), activeMode: d.getUint32(4, true), m0Count: d.getUint32(8, true),
    m4Count: d.getUint32(12, true), numShortfalls: d.getUint32(16, true), longestShortfall: d.getUint32(20, true), shortfallLimit: d.getUint32(24, true),
    threshold: d.getUint32(28, true), nextMode: d.getUint32(32, true), error: d.getUint32(36, true),
  };
}
const u32 = (a, b) => (a - b) >>> 0;

async function open() {
  const out_ = { usbInWorker: typeof navigator.usb !== 'undefined', crossOriginIsolated: self.crossOriginIsolated, sab: typeof SharedArrayBuffer !== 'undefined' };
  // Streaming decode of compressed audio inside a worker (for content-driven transmitters)
  out_.audioDecoderInWorker = typeof AudioDecoder !== 'undefined';
  if (out_.audioDecoderInWorker) {
    out_.audioCodecs = {};
    for (const codec of ['mp3', 'opus', 'mp4a.40.2', 'flac', 'vorbis']) {
      try { out_.audioCodecs[codec] = (await AudioDecoder.isConfigSupported({ codec, sampleRate: 44100, numberOfChannels: 2 })).supported; } catch (e) { out_.audioCodecs[codec] = String(e).slice(0, 60); }
    }
  }
  if (!out_.usbInWorker) return out_;
  const devices = await navigator.usb.getDevices();
  out_.grantedDevices = devices.length;
  dev = devices.find((d) => d.vendorId === 0x1d50 && d.productId === 0x6089) ?? null;
  if (!dev) return out_;
  await dev.open();
  if (dev.configuration === null) await dev.selectConfiguration(1);
  await dev.claimInterface(0);
  out_.board = (await inn(REQ.BOARD, 0, 0, 1)).getUint8(0);
  out_.firmware = new TextDecoder().decode(await inn(REQ.VERSION, 0, 0, 255));
  out_.usbVersion = `${dev.usbVersionMajor}.${dev.usbVersionMinor}`;
  out_.openedInWorker = true;
  return out_;
}

// A producer with no radio: fresh buffers at the real sample rate, paced by the clock (as WebUSB delivers them).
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

async function run(cfg) {
  if (cfg.synthetic) return runSynthetic(cfg);
  const { rate, freq, transferBytes, depth, seconds, hop, label } = cfg;
  await out(REQ.MODE, 0, 0);
  const p = new Uint8Array(8);
  const dv = new DataView(p.buffer);
  dv.setUint32(0, rate, true); dv.setUint32(4, 1, true);
  await out(REQ.RATE, 0, 0, p);
  const filt = cfg.filter;
  await out(REQ.FILTER, filt & 0xffff, filt >>> 16);
  const mhz = Math.floor(freq / 1e6);
  dv.setUint32(0, mhz, true); dv.setUint32(4, freq - mhz * 1e6, true);
  await out(REQ.FREQ, 0, 0, p);
  await out(REQ.AMP, 0, 0);
  await inn(REQ.LNA, 0, 16, 1);
  await inn(REQ.VGA, 0, 16, 1);
  if (!cfg.loopsFirst) await out(REQ.MODE, 1, 0);

  const res = { label, rate, transferBytes, depth, seconds, hop, statuses: {}, short: 0 };
  let bytes = 0; let completions = 0; let last = 0; let maxGap = 0; let stop = false;
  const gaps = new Float32Array(1 << 20); let ng = 0;
  let tFirst = 0; let bytesAtFirst = 0;
  // hop bookkeeping
  let sent = 0; let acked = 0; let maxOutstanding = 0; let hopLatMax = 0; let hopLatSum = 0; let dspMsSum = 0; let dspMsMax = 0; let wouldDrop = 0;
  const sentAt = new Map();
  if (hop && dspPort) {
    dspPort.onmessage = (ev) => {
      const { seq, ms } = ev.data;
      const t = sentAt.get(seq); sentAt.delete(seq);
      const lat = performance.now() - t;
      if (ms > recentDspMax) recentDspMax = ms;
      acked++; hopLatSum += lat; if (lat > hopLatMax) hopLatMax = lat; dspMsSum += ms; if (ms > dspMsMax) dspMsMax = ms;
    };
  }
  // Completion times of the last 256 transfers, to see what the host saw around a firmware overrun
  const RING = 255; const ringT = new Float64Array(RING + 1); let ringN = 0;
  let recentDspMax = 0;
  const loop = async () => {
    while (!stop) {
      let r;
      try { r = await dev.transferIn(1, transferBytes); } catch (e) { res.error = String(e); stop = true; return; }
      const t = performance.now();
      ringT[ringN & RING] = t; ringN++;
      res.statuses[r.status] = (res.statuses[r.status] ?? 0) + 1;
      const n = r.data ? r.data.byteLength : 0;
      if (n !== transferBytes) res.short++;
      if (!tFirst) { tFirst = t; bytesAtFirst = n; } else { const g = t - last; if (g > maxGap) maxGap = g; if (ng < gaps.length) gaps[ng++] = g; }
      last = t; bytes += n; completions++;
      if (hop && dspPort && r.data) {
        const out = sent - acked;
        if (out > maxOutstanding) maxOutstanding = out;
        if (out >= 8) wouldDrop++;
        const buf = r.data.buffer;
        sentAt.set(sent, t);
        dspPort.postMessage({ seq: sent++, buf, n }, [buf]);
      }
    }
  };
  // Firmware counters: poll once a second, accumulate modulo 2^32
  const polls = [];
  // The firmware zeroes its counters when receive starts, so totals are counted from zero (a baseline read here can
  // still hold the previous run's values).
  let m0Total = 0; let m4Total = 0; let prev = { m0Count: 0, m4Count: 0 }; const first = await m0();
  res.m0Supported = first.activeMode !== undefined;
  const loops = Array.from({ length: depth }, loop);
  if (cfg.loopsFirst) await out(REQ.MODE, 1, 0);
  const tStart = performance.now();
  // Optional extra garbage in this worker, to test whether collection pauses cause overruns
  let garbage = null; let junk = 0;
  if (cfg.garbageMbPerS) garbage = setInterval(() => { const a = new Uint8Array((cfg.garbageMbPerS * 1e6) / 100); a[a.length - 1] = 1; junk += a[a.length - 1]; }, 10);
  const pollMs = cfg.pollMs ?? 1000;
  const events = []; let lastCount = 0; let startupOverruns = null; let lastPollT = tStart; let maxPollGap = 0;
  const wallStart = now();
  const series = [];
  while (performance.now() - tStart < seconds * 1000 && !stop) {
    await new Promise((r) => setTimeout(r, pollMs));
    if (res.m0Supported) {
      const s = await m0();
      const tp = performance.now(); if (tp - lastPollT > maxPollGap) maxPollGap = tp - lastPollT;
      if (startupOverruns === null) { startupOverruns = s.numShortfalls; lastCount = s.numShortfalls; }
      if (s.numShortfalls !== lastCount) {
        // What the host saw in the window that contains the overrun: gaps between the last transfer completions
        const n = Math.min(ringN, 48); const g = [];
        for (let i = ringN - n + 1; i < ringN; i++) g.push(+(ringT[i & RING] - ringT[(i - 1) & RING]).toFixed(2));
        events.push({ atS: +((tp - tStart) / 1000).toFixed(2), sincePrevPollMs: +(tp - lastPollT).toFixed(1), added: s.numShortfalls - lastCount, longestSoFar: s.longestShortfall,
          gapsMaxMs: Math.max(...g), gapsMs: g, outstanding: sent - acked, dspMsMaxSinceLastEvent: recentDspMax });
        lastCount = s.numShortfalls; recentDspMax = 0;
      }
      lastPollT = tp;
      m0Total += u32(s.m0Count, prev.m0Count); m4Total += u32(s.m4Count, prev.m4Count); prev = s;
      polls.push(s.numShortfalls);
    }
    series.push([now(), bytes]);
  }
  if (garbage) clearInterval(garbage);
  res.junk = junk;
  stop = true;
  await Promise.all(loops);
  const tEnd = last;
  if (res.m0Supported) {
    const s = await m0();
    m0Total += u32(s.m0Count, prev.m0Count); m4Total += u32(s.m4Count, prev.m4Count);
    res.firmware = { startupOverruns, steadyOverruns: s.numShortfalls - (startupOverruns ?? 0), events, maxPollGapMs: maxPollGap, activeMode: s.activeMode, m0Error: s.error, shortfalls: s.numShortfalls, longestShortfallBytes: s.longestShortfall, shortfallLimit: s.shortfallLimit,
      m0Bytes: m0Total, m4Bytes: m4Total, hostBytes: bytes, m4MinusHost: m4Total - bytes, m0MinusM4End: u32(s.m0Count, s.m4Count) };
  }
  await out(REQ.MODE, 0, 0);
  const g = gaps.subarray(0, ng).slice().sort();
  const span = (tEnd - tFirst) / 1000;
  const sps = (bytes - bytesAtFirst) / 2 / span;
  Object.assign(res, {
    bytes, completions, seconds: span, samplesPerSecond: sps, rateErrorPpm: ((sps - rate) / rate) * 1e6, expectedGapMs: (transferBytes / 2 / rate) * 1000,
    gapMs: { p50: g[ng >> 1], p99: g[Math.floor(ng * 0.99)], p999: g[Math.floor(ng * 0.999)], max: maxGap }, wallStart, series: seconds > 60 && pollMs >= 1000 ? series : undefined,
  });
  if (hop) {
    await new Promise((r) => setTimeout(r, 300));
    res.hop = { sent, acked, maxOutstanding, wouldDropAt8: wouldDrop, latencyMsMean: hopLatSum / Math.max(1, acked), latencyMsMax: hopLatMax, dspMsMean: dspMsSum / Math.max(1, acked), dspMsMax,
      dspFractionOfRealTime: dspMsSum / 1000 / span };
  }
  return res;
}

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'port') { dspPort = m.port; return; }
    if (m.type === 'open') self.postMessage({ type: 'opened', result: await open() });
    if (m.type === 'run') self.postMessage({ type: 'ran', result: await run(m.cfg) });
    if (m.type === 'close') { if (dev) { try { await out(REQ.MODE, 0, 0); } catch {} await dev.close(); } self.postMessage({ type: 'closed' }); }
  } catch (e) {
    self.postMessage({ type: 'error', error: String(e && e.stack ? e.stack : e) });
  }
};
