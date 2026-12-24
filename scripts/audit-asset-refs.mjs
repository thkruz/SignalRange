/**
 * Lists audio clips and pictures that the code names but public/ lacks, and files
 * in public/ that no code names. Report only: it deletes and changes nothing.
 *
 *   node scripts/audit-asset-refs.mjs [--out <file>] [--root <dir>]
 *
 * Writes asset-audit-report.md (gitignored). Matching is by text, so read the
 * list before acting on it: a path built from variables can look unused.
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIO_FILE, assetReferences, cardReferences, listFiles, PICTURE_FILE, referenceState, toPosix } from './lib/asset-refs.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const root = resolve(opt('--root', join(dirname(fileURLToPath(import.meta.url)), '..')));
const publicDir = join(root, 'public');

const references = assetReferences(root);
const files = listFiles(publicDir)
  .map((file) => ({ path: toPosix(publicDir, file), size: statSync(file).size }))
  .filter(({ path }) => AUDIO_FILE.test(path) || PICTURE_FILE.test(path))
  .sort((a, b) => a.path.localeCompare(b.path))
  .map((file) => ({ ...file, state: referenceState(file.path, references) }));

const missingClips = new Set();
for (const file of listFiles(join(root, 'src', 'campaigns'))) {
  if (!file.endsWith('.ts')) continue;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/^\s*(?:\/\/|\*|\/\*)/u.test(line)) continue;
    for (const [, path] of line.matchAll(/['"`]\/(assets\/[^'"`$]+\.(?:mp3|ogg|wav|m4a))['"`]/giu)) {
      if (!existsSync(join(publicDir, path))) missingClips.add(path);
    }
  }
}
const missingCards = [...cardReferences(root).keys()].filter((card) => !existsSync(join(publicDir, 'assets', 'campaigns', card)));

const section = (title, lines) => [`## ${title} (${lines.length})`, '', ...lines.map((line) => `- ${line}`), ''];
const listed = (kind, state) => files.filter((f) => f.state === state && kind.test(f.path)).map((f) => `${f.path} (${Math.ceil(f.size / 1024)} KB)`);
const report = [
  '# Asset audit',
  '',
  `${files.length} audio and picture files under public/.`,
  '',
  ...section('Clips the campaigns name that have no file', [...missingClips].sort()),
  ...section('Cards the campaigns name that have no file', missingCards.sort()),
  ...section('Clips no code names', listed(AUDIO_FILE, 'unused')),
  ...section('Clips where only the file name appears in code', listed(AUDIO_FILE, 'name-only')),
  ...section('Pictures no code names', listed(PICTURE_FILE, 'unused')),
  ...section('Pictures where only the file name appears in code', listed(PICTURE_FILE, 'name-only')),
].join('\n');

const out = opt('--out', join(root, 'asset-audit-report.md'));
writeFileSync(out, report);
console.log(report.split('\n').filter((line) => line.startsWith('## ')).join('\n'));
