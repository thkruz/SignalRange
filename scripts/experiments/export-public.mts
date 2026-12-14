/**
 * Export the public experiment metadata (code, id, revision, title, lab) that a companion app or
 * website needs to link into SignalRange. Nothing else leaves the build: no station config, no
 * answers, no retired codes.
 *
 * Run from the repo root:
 *   npx tsx scripts/experiments/export-public.mts              # JSON to stdout
 *   npx tsx scripts/experiments/export-public.mts out.json     # write a file
 *   npx tsx scripts/experiments/export-public.mts --check f    # exit 1 when f differs from the manifest
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serializePublicExperimentMetadata } from '../../src/experiments/experiment-public';

const args = process.argv.slice(2);
const json = serializePublicExperimentMetadata();

if (args[0] === '--check') {
  const target = args[1];
  if (!target) {
    console.error('Usage: export-public.mts --check <path>');
    process.exit(2);
  }
  let current = '';
  try {
    current = readFileSync(resolve(target), 'utf8').replace(/\r\n/gu, '\n');
  } catch {
    console.error(`${target} is missing. Write it with: npx tsx scripts/experiments/export-public.mts ${target}`);
    process.exit(1);
  }
  if (current !== json) {
    console.error(`${target} is out of date with src/experiments/experiment-manifest.ts. Regenerate it with: npx tsx scripts/experiments/export-public.mts ${target}`);
    process.exit(1);
  }
  console.log(`${target} matches the experiment manifest.`);
} else if (args[0]) {
  writeFileSync(resolve(args[0]), json);
  console.log(`Wrote ${args[0]}`);
} else {
  process.stdout.write(json);
}
