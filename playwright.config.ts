import { defineConfig, devices } from '@playwright/test';

// SR_DEV_PORT lets a second worktree run its own dev server and specs beside the main tree's :3000.
const BASE_URL = `http://127.0.0.1:${process.env.SR_DEV_PORT || '3000'}`;

// E2E_STATIC=1 serves a prebuilt dev-mode bundle (dist-e2e/) from a zero-dependency static server instead of
// `rspack serve`. It builds only when dist-e2e is missing or E2E_REBUILD=1. See CLAUDE.md "E2E".
const STATIC = process.env.E2E_STATIC === '1';
const PORT = process.env.SR_DEV_PORT || '3000';
const DIST = process.env.E2E_DIST || 'dist-e2e';
// DIST is the output dir the e2e build empties (output.clean) and is spliced into a shell command: only the e2e dirs are allowed.
if (!/^dist-e2e(?:-[\w.-]+)?$/u.test(DIST)) throw new Error(`E2E_DIST must be dist-e2e or dist-e2e-<name>, got "${DIST}"`);
const STATIC_COMMAND = `node -e "const fs=require('fs');if(process.env.E2E_REBUILD==='1'||!fs.existsSync('${DIST}/index.html'))process.exit(require('child_process').spawnSync('pnpm run build:e2e',{stdio:'inherit',shell:true}).status||0)" && node scripts/e2e/serve-dist.mjs --port ${PORT} --dir ${DIST}`;

const REALTIME_SPEC = /sdr-engine\.spec\.ts$/u;

// `pnpm run test:engines`: Firefox and WebKit, which only a machine with these browsers of Playwright has (docs/browser-support.md)
const ENGINES = process.env.SR_ENGINES === '1';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // Local: 6 workers. Measured 2026-12-19 on a 12-core machine, static server, Brave, the five sandbox/engine specs
  // (ham-sandbox-antenna-handling, ham-sandbox-antenna-levels, sdr-engine, ham-sandbox-sdr, ham-sandbox-simulated-v3; 11 tests,
  // fullyParallel): 12 workers failed 2 of 2 runs (2 failures each), 8 workers failed 2 of 2 (3 and 4 failures), 6 workers passed
  // 2 of 3 (one run had the sdr-engine squelch/peak-hold test fail) and 1 worker passed 11 of 11. The failures are audio
  // underruns and level reads under CPU load: the simulated radio and audio run in real time. The 2026-11-15 measurement at 16
  // (whole suite equal to 1 worker) predates the simulated-radio load. SR_E2E_WORKERS overrides (lanes sharing the machine).
  workers: process.env.CI ? 1 : Number(process.env.SR_E2E_WORKERS || 6),
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
    ...(process.env.CI ? [['github'] as const] : []),
  ],
  timeout: 60000,
  expect: {
    timeout: 10000,
  },
  use: {
    // 127.0.0.1 (not localhost) so another dev server bound to IPv6 ::1:3000
    // cannot shadow the rspack server, which binds the IPv4/dual stack.
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // Missions begin at the computer, not on foot in the 3D rooms, and a test machine without a graphics card is not asked about it. A spec about the rooms sets this back to { cookies: [], origins: [] }.
    storageState: {
      cookies: [
        { name: 'sr-start', value: 'seated' },
        { name: 'sr-graphics', value: 'software' },
      ].map((cookie) => ({ ...cookie, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' as const })),
      origins: [],
    },
  },
  // 2026-12-19: sdr-engine.spec.ts measures real-time continuity (audio underruns, level reads) and reports "loss" when the
  // machine is saturated. Measured: each simulated-radio page uses about 0.75 core, and at page start the branch builds
  // station programmes in a worker (about 7.6 s CPU), so 6 workers reach 95%+ machine load in the first wave. The spec
  // passes alone, at 1 worker and as six copies of itself. So it is the teardown of the `chromium` project: Playwright runs a
  // teardown project after all its dependent's tests finish, even when some failed, and with one worker (serial). The
  // continuity check itself is not loosened.
  projects: ENGINES
    ? (['firefox', 'webkit'] as const).map((browserName) => ({ name: browserName, testMatch: /engines\/.*\.spec\.ts$/u, use: { browserName } }))
    : [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: [/gallery\//u, /engines\//u, REALTIME_SPEC],
      teardown: 'realtime',
    },
    // Real-time measurement specs: run alone, one page at a time, after the `chromium` project.
    {
      name: 'realtime',
      testMatch: REALTIME_SPEC,
      fullyParallel: false,
      use: { ...devices['Desktop Chrome'] },
    },
    // Dev gallery contact-sheet shots: no simulation timing, safe at high worker counts
    // (npx playwright test --project=gallery --workers=4). Run it on its own: in a default run it is not ordered against `realtime`.
    {
      name: 'gallery',
      testMatch: /gallery\/.*\.spec\.ts/u,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 1000 } },
    },
  ],
  webServer: {
    command: STATIC ? STATIC_COMMAND : 'pnpm run dev',
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: STATIC ? 300000 : 120000,
  },
});
