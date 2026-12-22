// Bundles the benchmark worker (browser) and the Node runner with esbuild from rftk's install. Output: C:/code/tmp/scene-bench/dist
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const rftk = `${root}lib/rftk/`;
const dist = 'C:/code/tmp/scene-bench/dist';
const require = createRequire(`${rftk}package.json`);
const esbuild = await import(pathToFileURL(createRequire(require.resolve('tsup')).resolve('esbuild')).href);
mkdirSync(dist, { recursive: true });
copyFileSync(`${root}public/sdr/rftk-dsp-simd.wasm`, `${dist}/rftk-dsp-simd.wasm`);
const alias = {
  '@rftk/dsp-types': `${rftk}packages/dsp-types/src/index.ts`,
  '@rftk/dsp-wasm': `${rftk}packages/dsp-wasm/src/index.ts`,
  '@rftk/demod': `${rftk}packages/demod/src/index.ts`,
  '@klgs/rf-environment': `${root}lib/klgs/packages/rf-environment/src/index.ts`,
  '@rftk/dsp-kernels': `${rftk}packages/dsp/src/kernels.ts`,
};
const common = { bundle: true, format: 'esm', target: 'es2022', logLevel: 'warning', alias };
await esbuild.build({ ...common, entryPoints: { worker: `${here}worker.ts` }, outdir: dist, platform: 'browser' });
await esbuild.build({ ...common, entryPoints: { 'node-run': `${here}node-run.ts` }, outfile: `${dist}/node-run.mjs`, platform: 'node' });
console.log('built');
