// Copies the rftk WebAssembly DSP builds into public/sdr, where the receiver engine fetches them, and writes the
// manifest that says exactly what they were built from. The engine checks each file against the sha256 in the manifest
// before running it.
//
//   1. In lib/rftk, with the Rust toolchain on PATH:   node packages/dsp-wasm/scripts/build.mjs
//   2. Here:                                           node scripts/sdr/sync-wasm.mjs
//
// The binaries are committed for now so the engine runs without a Rust toolchain. The plan is to take them from
// versioned rftk build artifacts once rftk publishes them; this script and public/sdr/*.wasm go away then.
//
// Refuses to run when the Rust sources differ from the rftk commit, because the manifest would then name a revision
// the binaries were not built from. `--allow-dirty` records that state instead (for local experiments, never commit).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const rftk = `${root}lib/rftk/`;
const from = `${rftk}packages/dsp-wasm/dist/`;
const to = `${root}public/sdr/`;
if (!existsSync(`${from}manifest.json`)) {
  console.error('No rftk WebAssembly build found. Build it in lib/rftk first: node packages/dsp-wasm/scripts/build.mjs');
  process.exit(1);
}
const git = (...args) => execFileSync('git', ['-C', rftk, ...args], { encoding: 'utf8' }).trim();
const SOURCES = ['crates/rftk-dsp', 'crates/rftk-dsp-wasm', 'packages/dsp-wasm/scripts/build.mjs'];
const dirty = git('status', '--porcelain', '--', ...SOURCES);
if (dirty && !process.argv.includes('--allow-dirty')) {
  console.error(`The Rust sources differ from the rftk commit:\n${dirty}\nCommit them in lib/rftk, rebuild, then run this again.`);
  process.exit(1);
}

/** sha256 over the tracked source files (path and content), so a rebuild can be checked against the same input. */
function sourceDigest() {
  const files = git('ls-files', '--', ...SOURCES)
    .split('\n')
    .filter((f) => f && !/(^|\/)target(-simd)?\//u.test(f))
    .sort();
  const h = createHash('sha256');
  for (const f of files) {
    h.update(`${f}\n`);
    // Line endings are normalised so the digest does not depend on the checkout's autocrlf setting
    h.update(readFileSync(`${rftk}${f}`, 'utf8').replace(/\r\n/gu, '\n'));
  }

  return { files: files.length, sha256: h.digest('hex') };
}

const tool = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' });

  return r.status === 0 ? r.stdout.trim() : null;
};
const rustcVerbose = tool('rustc', ['-vV']);
const built = JSON.parse(readFileSync(`${from}manifest.json`, 'utf8'));
mkdirSync(to, { recursive: true });
const artifacts = {};
for (const [id, a] of Object.entries(built.artifacts)) {
  copyFileSync(`${from}${a.file}`, `${to}${a.file}`);
  const bytes = readFileSync(`${to}${a.file}`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== a.sha256 || bytes.length !== a.bytes) {
    console.error(`${a.file} does not match the build manifest. Rebuild in lib/rftk.`);
    process.exit(1);
  }
  artifacts[id] = { file: a.file, bytes: a.bytes, sha256 };
}
const lockfile = `${rftk}crates/rftk-dsp-wasm/Cargo.lock`;
const manifest = {
  // Read by the engine: file names, sizes and checksums
  artifacts,
  builtWith: built.builtWith,
  rftkCommit: git('rev-parse', 'HEAD'),
  source: {
    repository: 'rftk (git submodule lib/rftk)',
    commit: git('rev-parse', 'HEAD'),
    commitDate: git('log', '-1', '--format=%cI'),
    dirty: Boolean(dirty),
    paths: SOURCES,
    ...sourceDigest(),
    cargoLockSha256: createHash('sha256').update(readFileSync(lockfile, 'utf8').replace(/\r\n/gu, '\n')).digest('hex'),
  },
  toolchain: {
    rustc: built.builtWith,
    rustcVerbose: rustcVerbose ? rustcVerbose.split('\n') : 'rustc was not on PATH when this manifest was written',
    cargo: tool('cargo', ['--version']),
    target: 'wasm32-unknown-unknown',
  },
  build: {
    script: 'lib/rftk/packages/dsp-wasm/scripts/build.mjs',
    profile: { 'opt-level': 3, lto: true, 'codegen-units': 1, panic: 'abort', debug: false },
    wasm: { cargo: 'cargo build --release --target wasm32-unknown-unknown --locked', RUSTFLAGS: '', features: [] },
    'wasm-simd': {
      cargo: 'cargo build --release --target wasm32-unknown-unknown --features simd --target-dir target-simd --locked',
      RUSTFLAGS: '-C target-feature=+simd128',
      features: ['simd'],
    },
  },
  reproduce: [
    'git -C lib/rftk checkout <source.commit>',
    'Install the Rust toolchain named in toolchain.rustc and the wasm32-unknown-unknown target (rustup target add wasm32-unknown-unknown).',
    'cd lib/rftk && node packages/dsp-wasm/scripts/build.mjs',
    'Compare the sha256 of packages/dsp-wasm/dist/*.wasm with artifacts.*.sha256 here.',
    'The same checksums were obtained from a second build on the machine that made these files. A build on another host or toolchain version has not been compared and may differ.',
  ],
  syncedAt: new Date().toISOString(),
};
writeFileSync(`${to}manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
const kb = readdirSync(to)
  .filter((f) => f.endsWith('.wasm'))
  .reduce((a, f) => a + statSync(`${to}${f}`).size, 0);
console.log(`copied ${Object.keys(artifacts).join(', ')} (${Math.round(kb / 1024)} KB) from rftk ${manifest.rftkCommit.slice(0, 7)}${dirty ? ' (DIRTY sources: do not commit)' : ''}`);
