// Copies the rftk WebAssembly DSP builds and their manifest into public/sdr, where the receiver engine fetches them.
// The builds come from lib/rftk (node packages/dsp-wasm/scripts/build.mjs there; needs the Rust toolchain).
// The engine checks each file against the sha256 in the manifest before running it.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const from = `${root}lib/rftk/packages/dsp-wasm/dist/`;
const to = `${root}public/sdr/`;
if (!existsSync(`${from}manifest.json`)) {
  console.error('No rftk WebAssembly build found. Build it in lib/rftk first: node packages/dsp-wasm/scripts/build.mjs');
  process.exit(1);
}
mkdirSync(to, { recursive: true });
const manifest = JSON.parse(readFileSync(`${from}manifest.json`, 'utf8'));
for (const a of Object.values(manifest.artifacts)) copyFileSync(`${from}${a.file}`, `${to}${a.file}`);
manifest.rftkCommit = execFileSync('git', ['-C', `${root}lib/rftk`, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
writeFileSync(`${to}manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`copied ${Object.keys(manifest.artifacts).join(', ')} from rftk ${manifest.rftkCommit.slice(0, 7)}`);
