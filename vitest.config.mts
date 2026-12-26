import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { SPACECRAFT_ALIASES } from './build/spacecraft-aliases.mts';

const PRIVATE_STUB_ID = '\0private-stub';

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
    globals: true,
    environment: 'jsdom',
    include: ['**/test/**/*.(spec|test).ts?(x)', '**/test/**/*.(spec|test).js?(x)'],
    // External plugin tests belong to their own repos; `pnpm run plugin -- test <name>`
    // runs them through vitest.external.config.mts.
    // .claude/worktrees holds agent worktrees (full repo copies); never collect their tests.
    exclude: ['node_modules/', 'dist/', 'src/engine/', 'lib/', 'e2e/', 'src/plugins-external/**', '**/.claude/**', 'supabase/**'],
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
    alias: [
      ...SPACECRAFT_ALIASES.map(([from, to]) => ({
        find: new RegExp(`^${from.replaceAll('*', '(.+)')}$`, 'u'),
        replacement: path.resolve(__dirname, to).replaceAll('\\', '/').replaceAll('*', '$1'),
      })),
      { find: '@app', replacement: path.resolve(__dirname, './src') },
      { find: '@rftk/dsp-types', replacement: path.resolve(__dirname, './lib/rftk/packages/dsp-types/src/index.ts') },
      { find: '@rftk/dsp-kernels', replacement: path.resolve(__dirname, './lib/rftk/packages/dsp/src/kernels.ts') },
      { find: '@rftk/iq-rtlsdr', replacement: path.resolve(__dirname, './lib/rftk/packages/iq-sources/src/rtlsdr-webusb.ts') },
      { find: '@rftk/iq-hackrf', replacement: path.resolve(__dirname, './lib/rftk/packages/iq-sources/src/hackrf-webusb.ts') },
      // klgs packages import rftk by its bare package name
      { find: 'rftk', replacement: path.resolve(__dirname, './lib/rftk/src/index.ts') },
      { find: '@rftk/dsp-wasm', replacement: path.resolve(__dirname, './lib/rftk/packages/dsp-wasm/src/index.ts') },
      { find: '@rftk/demod', replacement: path.resolve(__dirname, './lib/rftk/packages/demod/src/index.ts') },
      { find: '@rftk/signal-synth', replacement: path.resolve(__dirname, './lib/rftk/packages/signal-synth/src/index.ts') },
      { find: '@rftk/rx-frontend', replacement: path.resolve(__dirname, './lib/rftk/packages/rx-frontend/src/index.ts') },
      { find: '@rftk/network', replacement: path.resolve(__dirname, './lib/rftk/packages/network/src/index.ts') },
      { find: '@rftk', replacement: path.resolve(__dirname, './lib/rftk/src/index.ts') },
      { find: '@engine', replacement: path.resolve(__dirname, './src/engine') },
      { find: '@plugins-external', replacement: path.resolve(__dirname, './src/plugins-external') },
    ],
  },
});
