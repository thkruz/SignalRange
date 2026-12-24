/**
 * Writes the curriculum matrix and NICE role coverage to docs/curriculum/ (Markdown and CSV).
 * The scenario files need the app's path aliases and a DOM, so the writing runs inside the Vitest
 * file that also checks the committed copies are current.
 *
 *   node scripts/curriculum-matrix.mjs
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'test/campaigns/curriculum-matrix.test.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, CURRICULUM_WRITE: '1' },
});
process.exit(result.status ?? 1);
