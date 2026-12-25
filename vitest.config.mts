import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const PRIVATE_STUB_ID = '\0private-stub';

// The private app has packages of its own. Without them the tests that need them cannot load, so they are left out.
const PRIVATE_APP = path.resolve(__dirname, 'src/private/app');
const privateTests = fs.existsSync(path.join(PRIVATE_APP, 'test')) && !fs.existsSync(path.join(PRIVATE_APP, 'node_modules/ts-morph')) ? fs.readdirSync(path.join(PRIVATE_APP, 'test')) : [];
const skippedPrivateTests = privateTests.filter((file) => file.endsWith('.test.ts') && fs.readFileSync(path.join(PRIVATE_APP, 'test', file), 'utf8').includes('authoring/server/scenario-source'));
if (skippedPrivateTests.length) {
  console.warn(`SKIPPED: ${skippedPrivateTests.length} test files of src/private/app, because its packages are not installed. Run "npm ci" in src/private/app.`);
}

export default defineConfig({
  plugins: [
    /*
     * Tests run as the OSS edition, but Vite's import analysis still resolves
     * `import('@private/...')` inside the dead `__IS_PRIVATE__` branch. CI has no
     * private submodule, so point every @private specifier at an empty module
     * rather than the real directory. Local and CI runs then see the same graph.
     */
    {
      name: 'private-stub',
      enforce: 'pre',
      resolveId: (id) => (id === '@private' || id.startsWith('@private/') ? PRIVATE_STUB_ID : null),
      load: (id) => (id === PRIVATE_STUB_ID ? 'export {};' : null),
    },
  ],
  // Build-time flags from rspack DefinePlugin. Tests always run as the OSS edition.
  define: {
    __IS_PRIVATE__: 'false',
    __AUTHORING__: 'false',
    __DEV_HOOKS__: 'true',
    __FEEDBACK_EDGE_LIVE__: 'false',
    __KT_EMBED_LICENSE__: JSON.stringify(process.env.KT_EMBED_LICENSE || ''),
  },
  test: {
    /*
     * Cap fork concurrency. The default (one fork per logical core) makes the
     * initial worker burst exceed what Windows will commit on a many-core box,
     * and forks die semi-randomly with "Zone Allocation failed - process out of
     * memory", which would fail the pre-push run. 12 forks bounds peak memory;
     * CI runners (2-4 cores) are unaffected. (keeptrack-space 0a878970)
     */
    maxWorkers: Math.min(12, Math.max(1, os.availableParallelism() - 1)),
    /*
     * 60 s for one test and for one hook, instead of 5 s and 10 s. Several tests compute for seconds on a quiet
     * machine (whole-station checks, rendered radio blocks). With a browser suite or another push beside them they
     * take several times as long, and the pre-push run failed on tests with nothing wrong (#457). The limit is there
     * to end a test that hangs. It is no speed check: a test about speed measures and asserts it itself. A test that
     * needs longer than this sets its own limit.
     */
    testTimeout: 60_000,
    hookTimeout: 60_000,
    globals: true,
    environment: 'jsdom',
    include: ['**/test/**/*.(spec|test).ts?(x)', '**/test/**/*.(spec|test).js?(x)'],
    // External plugin tests belong to their own repos; `pnpm run plugin -- test <name>`
    // runs them through vitest.external.config.mts.
    // .claude/worktrees holds agent worktrees (full repo copies); never collect their tests.
    exclude: ['node_modules/', 'dist/', 'src/engine/', 'lib/', 'e2e/', 'src/plugins-external/**', '**/.claude/**', 'supabase/**', ...skippedPrivateTests.map((file) => `src/private/app/test/${file}`)],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
      // Measure the app, not the harness. Without an explicit include, v8 only
      // reports files a test happened to import, which flatters the numbers.
      include: ['src/**/*.ts'],
      exclude: [
        '**/node_modules/**',
        'dist/**',
        'test/**',
        'e2e/**',
        // Vendored engine and its bundled ootk copy are not ours to cover.
        'src/engine/**',
        '**/*.d.ts',
        '**/*.test.ts',
        '**/*.spec.ts',
        // Private submodule has its own repo and its own tests.
        'src/private/**',
        // Installed external plugins are third-party code with their own tests.
        'src/plugins-external/**',
      ],
      // Keep the report when the run fails, so a red suite still shows what it
      // did and did not reach.
      reportOnFailure: true,
      /*
       * Baselined 2026-09-12 against actuals of statements 72.94 / branches
       * 59.81 / functions 73.61 / lines 73.96, set just below each so normal
       * variation does not trip the gate. This is a ratchet: raise it as
       * coverage climbs, never lower it to make a run pass.
       */
      thresholds: {
        statements: 72,
        branches: 59,
        functions: 73,
        lines: 73,
      },
    },
    setupFiles: ['./vitest.setup.ts'],
    // The suite's chatter (EventBus emit logs, per-tick OMT and objective-station
    // warnings) wrote a 215 MB log. Logger [LOG]/[INFO] lines are diagnostics only and
    // these two warnings repeat per tick; tests that assert on console.warn/Logger use
    // spies and are unaffected, because this filters only what is printed.
    onConsoleLog(log: string) {
      if (log.includes('[LOG] ') || log.includes('[INFO] ')) return false;
      if (log.includes('[WARN] OMTModule Cannot update cross-pol')) return false;
      if (/Ground station '.*' not found for objective/.test(log)) return false;
      return undefined;
    },
    // `deps.inline` for uuid and ootk was a pre-vitest-1 workaround. Verified
    // unnecessary on vitest 4 (full suite green without it), so it is gone
    // rather than moved to its modern `server.deps.inline` spelling.
  },
  resolve: {
    alias: {
      '@app': path.resolve(__dirname, './src'),
      '@rftk/dsp-types': path.resolve(__dirname, './lib/rftk/packages/dsp-types/src/index.ts'),
      '@rftk/dsp-kernels': path.resolve(__dirname, './lib/rftk/packages/dsp/src/kernels.ts'),
      // klgs packages import rftk by its bare package name
      'rftk/rx-frontend': path.resolve(__dirname, './lib/rftk/packages/rx-frontend/src/index.ts'),
      '@klgs/equipment/receivers': path.resolve(__dirname, './lib/klgs/packages/equipment/src/receivers'),
      rftk: path.resolve(__dirname, './lib/rftk/src/index.ts'),
      '@klgs/equipment/hardware/products': path.resolve(__dirname, './lib/klgs/packages/equipment/src/hardware/products.ts'),
      '@klgs/equipment/db': path.resolve(__dirname, './lib/klgs/packages/equipment/src/db.ts'),
      '@klgs/equipment': path.resolve(__dirname, './lib/klgs/packages/equipment/src/index.ts'),
      '@klgs/rf-environment': path.resolve(__dirname, './lib/klgs/packages/rf-environment/src/index.ts'),
      '@klgs/space-link': path.resolve(__dirname, './lib/klgs/packages/space-link/src/index.ts'),
      '@klgs/spectrum-plan': path.resolve(__dirname, './lib/klgs/packages/spectrum-plan/src/index.ts'),
      '@klgs/station-plan': path.resolve(__dirname, './lib/klgs/packages/station-plan/src/index.ts'),
      '@rftk/dsp-wasm': path.resolve(__dirname, './lib/rftk/packages/dsp-wasm/src/index.ts'),
      '@rftk/demod': path.resolve(__dirname, './lib/rftk/packages/demod/src/index.ts'),
      '@rftk/signal-synth': path.resolve(__dirname, './lib/rftk/packages/signal-synth/src/index.ts'),
      '@rftk/rx-frontend': path.resolve(__dirname, './lib/rftk/packages/rx-frontend/src/index.ts'),
      '@rftk/network': path.resolve(__dirname, './lib/rftk/packages/network/src/index.ts'),
      '@rftk': path.resolve(__dirname, './lib/rftk/src/index.ts'),
      '@engine': path.resolve(__dirname, './src/engine'),
      '@plugins-external': path.resolve(__dirname, './src/plugins-external'),
    },
  },
});
