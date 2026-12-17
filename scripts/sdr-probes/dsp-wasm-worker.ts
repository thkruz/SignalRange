// Transfer-hop DSP stage running rftk's WebAssembly pipelines: a full-band spectrum and one channel (mix, 63-tap FIR,
// decimate by 32, spectrum). It measures the processing time of each transferred buffer inside this worker.
import { WasmBackend, type WasmPipeline } from '../../lib/rftk/packages/dsp-wasm/src/index.js';

let port: MessagePort | null = null;
let full: WasmPipeline | null = null;
let chan: WasmPipeline | null = null;
let chan2: WasmPipeline | null = null;
let backend: WasmBackend | null = null;
let convertOnly = false;
let next = 0n;
let spectra = 0;

function lowPass(n: number, cutoff: number, fs: number): number[] {
  const t: number[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const m = i - (n - 1) / 2;
    const x = (2 * cutoff) / fs;
    const v = (m === 0 ? x : Math.sin(Math.PI * x * m) / (Math.PI * m)) * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (n - 1)));
    t.push(v);
    sum += v;
  }
  return t.map((v) => v / sum);
}

self.onmessage = async (ev: MessageEvent) => {
  const m = ev.data;
  if (m.type === 'init') {
    try {
      const variant = m.variant as 'wasm' | 'wasm-simd';
      const bytes = new Uint8Array(await (await fetch(new URL(variant === 'wasm-simd' ? 'rftk-dsp-simd.wasm' : 'rftk-dsp.wasm', self.location.href))).arrayBuffer());
      const be = await WasmBackend.load(variant, bytes);
      const base = { format: 'cs8' as const, sampleRateHz: m.rate, window: 'hann' as const, fftSize: 4096, maxFrameBytes: 1 << 20 };
      const scene = m.scene as string;
      backend = be;
      convertOnly = scene === 'convert';
      // Scenes that isolate one cost: 'convert' (wire to float only), 'mix' (convert, mix, FFT), 'decim' (convert, 63-tap FIR by 32, no mix),
      // 'vfo2' (two channels), 'sharp' (one channel with a 511-tap filter by 32, the size a replacement filter needs).
      full = scene === 'both' || scene === 'fullband' ? be.createPipeline({ ...base, mixHz: 0, taps: [1], decimation: 1, averages: 8 }) : null;
      const ch = (mixHz: number, taps: number) => be.createPipeline({ ...base, mixHz, taps: lowPass(taps, 100_000, m.rate), decimation: 32, averages: 4 });
      chan = scene === 'both' || scene === 'channel' || scene === 'vfo2' ? ch(250_000, 63) : scene === 'decim' ? ch(0, 63) : scene === 'sharp' ? ch(250_000, 511) : null;
      chan2 = scene === 'vfo2' ? ch(-1_000_000, 63) : scene === 'mix' ? be.createPipeline({ ...base, mixHz: 250_000, taps: [1], decimation: 1, averages: 8 }) : null;
      (self as unknown as Worker).postMessage({ type: 'ready', variant, scene: m.scene });
    } catch (e) {
      (self as unknown as Worker).postMessage({ type: 'error', error: String((e as Error).stack ?? e) });
    }
    return;
  }
  if (m.type !== 'port') return;
  port = m.port as MessagePort;
  port.onmessage = (e: MessageEvent) => {
    const t0 = performance.now();
    const { seq, buf, n } = e.data as { seq: number; buf: ArrayBuffer; n: number };
    const wire = new Uint8Array(buf, 0, n & ~1);
    if (full) {
      full.process(wire, next);
      spectra += full.drain().length;
    }
    if (chan) {
      chan.process(wire, next);
      spectra += chan.drain().length;
    }
    if (chan2) {
      chan2.process(wire, next);
      spectra += chan2.drain().length;
    }
    if (convertOnly && backend) spectra += backend.convert('cs8', wire).length & 1;
    next += BigInt(wire.length >> 1);
    port?.postMessage({ seq, ms: performance.now() - t0, spectra });
  };
};
