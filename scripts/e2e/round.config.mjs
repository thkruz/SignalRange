// The browser part of the full test round (scripts/e2e/full-round.mjs starts it). It tests one finished build and never an older server.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// An import of the .ts file fails here ("Cannot use import statement outside a module"); Playwright translates what is required
const base = createRequire(import.meta.url)('../../playwright.config.ts').default;

const root = fileURLToPath(new URL('../../', import.meta.url));
const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: start the round with "pnpm run test:round"`);
  return value;
};
const port = need('SR_DEV_PORT');
const out = need('SR_ROUND_OUT');
const isEngines = process.env.SR_ENGINES === '1';

export default {
  ...base,
  testDir: `${root}e2e`,
  outputDir: `${out}-files`,
  forbidOnly: true,
  retries: 0,
  // Ends a group that hangs, and still writes the report of what ran
  globalTimeout: 5 * 3600 * 1000,
  reporter: [['list'], ['json', { outputFile: `${out}.json` }]],
  projects: isEngines
    ? base.projects
    : base.projects
        .filter((project) => project.name === need('SR_ROUND_PROJECT'))
        .map((project) => ({
          ...project,
          teardown: undefined,
          timeout: 240000,
          use: {
            ...project.use,
            actionTimeout: 20000,
            launchOptions: { executablePath: need('SR_E2E_BROWSER'), args: [`--use-angle=${need('SR_E2E_ANGLE')}`, '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] },
          },
        })),
  webServer: {
    cwd: root,
    command: `node scripts/e2e/serve-dist.mjs --port ${port} --dir dist-e2e`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 60000,
  },
};
