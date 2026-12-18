import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SIGNALBENCH_NAME, SIGNALBENCH_NOT_RUNNING, SIGNALBENCH_OPEN_LABEL, signalbenchAbout } from '@app/sdr/app/signalbench';
import { describe, expect, it } from 'vitest';

/** Generic sentences that may still say "SDR program" or "SDR app", by exact text. None are kept today. */
const ALLOWED_GENERIC: readonly string[] = [];

const ROOTS = ['src/sdr/app', 'src/ham/ui/bench'];
const FORBIDDEN = /SDR (program|app)\b/u;

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourceFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));

/** Lines of code and strings: whole-line and trailing comments are not user-facing */
const codeLines = (file: string): string[] =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/u.test(l))
    .map((l) => l.replace(/\s\/\/.*$/u, ''));

describe('SignalBench product name', () => {
  it('is SignalBench, and the derived labels use it', () => {
    expect(SIGNALBENCH_NAME).toBe('SignalBench');
    expect(SIGNALBENCH_NOT_RUNNING).toBe('SignalBench not running');
    expect(SIGNALBENCH_OPEN_LABEL).toBe('Open SignalBench');
    expect(signalbenchAbout()).toMatch(/^SignalBench v\S+$/u);
  });

  it('no user-facing string under src/sdr/app or src/ham/ui/bench still says "SDR program" or "SDR app"', () => {
    const offenders: string[] = [];
    for (const root of ROOTS) {
      for (const file of sourceFiles(root)) {
        for (const line of codeLines(file)) {
          if (FORBIDDEN.test(line) && !ALLOWED_GENERIC.some((a) => line.includes(a))) offenders.push(`${file}: ${line.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
