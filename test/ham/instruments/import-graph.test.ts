import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type ReadSource, runtimeSpecifiers, walkImports } from './import-graph';

const root = path.resolve(__dirname, '../../..');
const instrumentsDir = path.join(root, 'src/ham/instruments');
// Read first and treat any failure (missing path, a directory) as "no file": checking and then reading would race.
const readDisk: ReadSource = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return undefined;
  }
};

function listTs(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listTs(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
}

describe('instruments import graph', () => {
  const entries = listTs(instrumentsDir);

  it('reaches no hardware, sdr, iq-source, usb/serial/hid or node built-in module', () => {
    const r = walkImports(root, entries, readDisk);
    expect(r.violations).toEqual([]);
  });

  it('is not vacuous: it visits the instruments files and the network package and its core dependencies', () => {
    const r = walkImports(root, entries, readDisk);
    const rel = r.visited.map((f) => path.relative(root, f).replace(/\\/gu, '/'));
    expect(entries.length).toBeGreaterThanOrEqual(5);
    expect(r.visited.length).toBeGreaterThan(15);
    expect(rel).toContain('lib/rftk/packages/network/src/index.ts');
    expect(rel).toContain('lib/rftk/packages/network/src/touchstone.ts');
    expect(rel.some((f) => f.startsWith('lib/rftk/src/core/'))).toBe(true);
  });

  it('fails on planted bad imports (virtual files, nothing written)', () => {
    const fake = path.join(instrumentsDir, 'planted.ts');
    const plants: Array<[string, string]> = [
      ['hardware', "import { x } from '../hardware/device';"],
      ['sdr', "import { x } from '../../sdr/engine/thing';"],
      ['node builtin', "import fs from 'node:fs';"],
      ['bare builtin', "import { spawn } from 'child_process';"],
      ['iq-sources', "import { y } from '@rftk/iq-rtlsdr';"],
      ['usb name', "import { z } from './webusb-adapter';"],
      ['dynamic', "const m = await import('node:net');"],
    ];
    for (const [label, line] of plants) {
      const read: ReadSource = (f) => (f === fake ? line : (readDisk(f) ?? (f.endsWith('.ts') ? 'export {};' : undefined)));
      const r = walkImports(root, [fake], read);
      expect(r.violations.length, label).toBeGreaterThan(0);
    }
  });

  it('parses multi-line imports, ignores type-only imports and comments', () => {
    const src =
      "import type { A } from 'node:fs';\n// import x from 'node:net';\n/* import y from 'node:os'; */\nimport {\n  a,\n  b,\n} from './x';\nexport * from './y';\nexport type { T } from 'node:path';\nimport './side';\nconst z = import('./lazy');";
    expect(runtimeSpecifiers(src).sort()).toEqual(['./lazy', './side', './x', './y']);
  });
});
