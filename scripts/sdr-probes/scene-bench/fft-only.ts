// "FFT only" measurement (Phase 51 stage 0): the rftk wasm spectrum pipeline with pass-through taps at several FFT sizes,
// fed 131072-sample blocks of 8 MS/s float (cf32) input. Runs unchanged in a browser worker and in Node.
import type { WasmBackend, WasmPipeline } from '@rftk/dsp-wasm';

export const FFT_FS = 8_000_000;
export const FFT_SAMPLES = 131_072;
export const FFT_BLOCK_MS = (FFT_SAMPLES / FFT_FS) * 1000;
/** Frame stride of the design under test (samples). Frames of N points overlap when N > stride. */
export const DESIGN_STRIDE = 8192;
export const FFT_SIZES = [4096, 8192, 10_240, 16_384];
/** Pseudo size for the no-FFT baseline: a frame this long never completes inside one block, so no FFT runs. */
const BASELINE_SIZE = 1 << 20;

export interface FftOnlyConfig {
  warmupBlocks: number;
  blocks: number;
}
export interface FftOnlyResult {
  mode: 'fft-only';
  blocks: number;
  blockMs: number;
  designStride: number;
  sizes: number[];
  /** Sizes the kernel refused, with the error text. */
  unsupported: Record<string, string>;
  /** Per case ('baseline', 'fft<N>'): per measured block, ms (process plus drain). */
  samples: Record<string, number[]>;
  /** Per size: spectrum frames emitted in each measured block (block order). */
  frames: Record<string, number[]>;
}

function makeInput(): Uint8Array {
  const iq = new Float32Array(2 * FFT_SAMPLES);
  const tones = [-3_100_000, -1_250_000, 400_000, 2_050_000];
  let s = 0x9e3779b9;
  for (let i = 0; i < FFT_SAMPLES; i++) {
    let re = 0;
    let im = 0;
    for (const f of tones) {
      const ph = (2 * Math.PI * f * i) / FFT_FS;
      re += 0.15 * Math.cos(ph);
      im += 0.15 * Math.sin(ph);
    }
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    re += ((s >>> 0) / 0xffffffff - 0.5) * 0.02;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    im += ((s >>> 0) / 0xffffffff - 0.5) * 0.02;
    iq[2 * i] = re;
    iq[2 * i + 1] = im;
  }
  return new Uint8Array(iq.buffer);
}

function pipeline(backend: WasmBackend, fftSize: number): WasmPipeline {
  // Pass-through: no mix, one unity tap, no decimation, one frame per spectrum (no averaging), Hann window.
  return backend.createPipeline({ format: 'cf32', sampleRateHz: FFT_FS, mixHz: 0, taps: [1], decimation: 1, fftSize, window: 'hann', averages: 1, maxFrameBytes: 1 << 22 });
}

export async function runFftOnly(backend: WasmBackend, cfg: FftOnlyConfig, clock: () => number, progress: (s: string) => void): Promise<FftOnlyResult> {
  const wire = makeInput();
  const result: FftOnlyResult = { mode: 'fft-only', blocks: cfg.blocks, blockMs: FFT_BLOCK_MS, designStride: DESIGN_STRIDE, sizes: [], unsupported: {}, samples: {}, frames: {} };
  const cases: { key: string; size: number }[] = [{ key: 'baseline', size: BASELINE_SIZE }, ...FFT_SIZES.map((n) => ({ key: `fft${n}`, size: n }))];
  for (const c of cases) {
    let pipe: WasmPipeline;
    try {
      pipe = pipeline(backend, c.size);
    } catch (e) {
      result.unsupported[c.key] = String((e as Error).message ?? e);
      continue;
    }
    if (c.key !== 'baseline') result.sizes.push(c.size);
    const ms: number[] = [];
    const frames: number[] = [];
    let start = 0n;
    for (let i = 0; i < cfg.warmupBlocks + cfg.blocks; i++) {
      const t0 = clock();
      pipe.process(wire, start);
      const n = pipe.drain().length;
      const dt = clock() - t0;
      start += BigInt(FFT_SAMPLES);
      if (i >= cfg.warmupBlocks) {
        ms.push(dt);
        frames.push(n);
      }
      if (i % 600 === 0) {
        progress(`fft-only ${c.key} ${i}/${cfg.warmupBlocks + cfg.blocks}`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    pipe.dispose();
    result.samples[c.key] = ms;
    result.frames[c.key] = frames;
  }
  return result;
}
