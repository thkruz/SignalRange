import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SPACECRAFT_ALIASES } from '../../build/spacecraft-aliases.mts';

const root = path.resolve(__dirname, '../..');

describe('spacecraft aliases', () => {
  it('match the paths in tsconfig.spacecraft.json', () => {
    const { config } = ts.parseConfigFileTextToJson('tsconfig.spacecraft.json', readFileSync(path.join(root, 'tsconfig.spacecraft.json'), 'utf8'));
    const paths = config.compilerOptions.paths as Record<string, string[]>;
    const listed = Object.entries(paths).filter(([name]) => name !== 'rftk');
    const expected = SPACECRAFT_ALIASES.map(([name, target]) => [name, [`./${target}`]]);
    expect(Object.fromEntries(listed)).toEqual(Object.fromEntries(expected));
  });
});
