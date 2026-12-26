import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

describe('check-production-bundle', () => {
  let dist: string;
  const run = () => spawnSync(process.execPath, [resolve('scripts/check-production-bundle.mjs'), dist], { encoding: 'utf8' });

  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), 'sr-hooks-'));
  });
  afterEach(() => rmSync(dist, { recursive: true, force: true }));

  it('stops when there is no build to look at', () => {
    expect(run().status).toBe(2);
  });

  it('finds a hook in any script and names the file', () => {
    writeFileSync(join(dist, 'main.1.js'), 'start()');
    writeFileSync(join(dist, '12.2.js'), 'window.debugObjective=e=>e;if(window.AUTO_CLOSE_DIALOGS)x()');
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('12.2.js: debugObjective, window.AUTO_CLOSE_DIALOGS');
  });

  it('finds modules that a source map setting wrapped in eval', () => {
    writeFileSync(join(dist, 'main.1.js'), 'start()');
    writeFileSync(join(dist, 'worker.2.js'), 'eval("start()\\n//# sourceURL=webpack-internal:///./src/a.ts\\n")');
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('worker.2.js: modules wrapped in eval');
  });

  it('leaves the names that are not hooks, and KeepTrack, alone', () => {
    writeFileSync(join(dist, 'main.1.js'), 'log.advanceClock(5);on("AUTO_CLOSE_DIALOGS");post("/__site3d/layout/")');
    mkdirSync(join(dist, 'keeptrack'));
    writeFileSync(join(dist, 'keeptrack', 'main.js'), 'DEVELOPER_MODE');
    expect(run().status).toBe(0);
  });
});
