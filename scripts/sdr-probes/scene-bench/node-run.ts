// Node run of the same benchmark (comparison only). Usage: node dist/node-run.mjs <out.json> <blocks> <warmup>
import { readFileSync, writeFileSync } from 'node:fs';
import { WasmBackend } from '@rftk/dsp-wasm';
import { type BenchConfig, type BenchResult, runBench } from './scene';

const [out, blocksArg, warmArg] = process.argv.slice(2);
const backend = await WasmBackend.load('wasm-simd', new Uint8Array(readFileSync('public/sdr/rftk-dsp-simd.wasm')));
const results: BenchResult[] = [];
for (const mode of ['today-wfm', 'today-nfm', 'scene'] as BenchConfig['mode'][]) {
  const cfg: BenchConfig = { mode, blocks: Number(blocksArg), warmupBlocks: Number(warmArg) };
  results.push(await runBench(backend, cfg, () => performance.now(), (s) => console.log(s)));
}
writeFileSync(out, JSON.stringify({ results }));
