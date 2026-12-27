/** License texts of the npm packages, and the credits file that players read. */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionPackages } from '../../scripts/third-party-notices.mjs';

const LOCK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@scope/app':
        specifier: ^1.0.0
        version: 1.2.0(peer@3.0.0)
    devDependencies:
      builder:
        specifier: ^9.0.0
        version: 9.0.0

packages:

  builder@9.0.0:
    resolution: {integrity: sha512-x}

snapshots:

  '@scope/app@1.2.0(peer@3.0.0)':
    dependencies:
      '@types/node': 24.0.0
      deep: 2.0.0
      peer: 3.0.0

  '@types/node@24.0.0': {}

  builder@9.0.0: {}

  deep@2.0.0: {}

  peer@3.0.0:
    optionalDependencies:
      deep: 2.0.0
`;

describe('third-party notices', () => {
  it('follows dependencies, and leaves out build tools and type packages', () => {
    expect(productionPackages(LOCK)).toEqual([
      { name: '@scope/app', version: '1.2.0' },
      { name: 'deep', version: '2.0.0' },
      { name: 'peer', version: '3.0.0' },
    ]);
  });

  it('has a license file that matches the lock file', () => {
    const run = spawnSync(process.execPath, [join('scripts', 'third-party-notices.mjs'), '--check'], { encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });
});

describe('credits', () => {
  it('lists only items with a recorded source', () => {
    expect(readFileSync(join('public', 'credits.txt'), 'utf8')).not.toMatch(/unknown|to confirm|at least some/iu);
  });
});
