// Bundles the WebAssembly DSP worker for the probes (esbuild from rftk's install) and copies the rftk wasm artifacts.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const rftk = fileURLToPath(new URL('../../lib/rftk/', import.meta.url));
const require = createRequire(`${rftk}package.json`);
const esbuild = await import(pathToFileURL(createRequire(require.resolve('tsup')).resolve('esbuild')).href);
mkdirSync(`${here}dist`, { recursive: true });
for (const f of ['rftk-dsp.wasm', 'rftk-dsp-simd.wasm']) copyFileSync(`${rftk}packages/dsp-wasm/dist/${f}`, `${here}dist/${f}`);
await esbuild.build({
  entryPoints: { 'dsp-wasm-worker': `${here}dsp-wasm-worker.ts` },
  outdir: `${here}dist`,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'browser',
  logLevel: 'warning',
  alias: { '@rftk/dsp-types': `${rftk}packages/dsp-types/src/index.ts` },
});
console.log('built');
