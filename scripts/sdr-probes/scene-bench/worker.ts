// Browser worker: loads the SIMD WebAssembly build and runs one benchmark mode per 'run' message.
import { WasmBackend } from '@rftk/dsp-wasm';
import { type FftOnlyConfig, runFftOnly } from './fft-only';
import { type BenchConfig, runBench } from './scene';

let backend: WasmBackend | null = null;

self.onmessage = async (ev: MessageEvent) => {
  const post = (m: unknown): void => (self as unknown as Worker).postMessage(m);
  try {
    const m = ev.data as { type: 'init' } | { type: 'run'; cfg: BenchConfig } | { type: 'run-fft-only'; cfg: FftOnlyConfig };
    if (m.type === 'init') {
      backend = await WasmBackend.load('wasm-simd', new Uint8Array(await (await fetch('rftk-dsp-simd.wasm')).arrayBuffer()));
      post({ type: 'ready', crossOriginIsolated: self.crossOriginIsolated });
    } else if (backend && m.type === 'run-fft-only') {
      const r = await runFftOnly(backend, m.cfg, () => performance.now(), (s) => post({ type: 'progress', s }));
      post({ type: 'result', result: r });
    } else if (backend) {
      const r = await runBench(backend, m.cfg, () => performance.now(), (s) => post({ type: 'progress', s }));
      post({ type: 'result', result: r });
    }
  } catch (e) {
    post({ type: 'error', error: String((e as Error).stack ?? e) });
  }
};
