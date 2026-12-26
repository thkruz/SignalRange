// Static development build. Keep the campaign worker count separate from the real-time projects.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { START_STATE } from './start-state.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const executablePath = process.env.SR_E2E_BROWSER || 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
if (!existsSync(executablePath)) throw new Error('Set SR_E2E_BROWSER to the installed Chromium browser executable');
const port = Number(process.env.SR_DEV_PORT || 41329);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SR_DEV_PORT');
const baseURL = 'http://127.0.0.1:' + port;

export default defineConfig({
  testDir: '../../e2e',
  testMatch: '**/specs/*-full-completion.spec.ts',
  outputDir: '../../test-results/campaigns',
  forbidOnly: true,
  fullyParallel: false,
  workers: 12,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 10000 },
  reporter: 'dot',
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        baseURL,
        headless: true,
        storageState: START_STATE,
        launchOptions: {
          executablePath,
          args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--mute-audio', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'],
        },
      },
    },
  ],
  webServer: {
    cwd: root,
    command: 'node scripts/e2e/serve-dist.mjs --port ' + port,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
