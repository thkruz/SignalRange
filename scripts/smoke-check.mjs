/**
 * Short check of a deployed SignalRange: node scripts/smoke-check.mjs <address> [--commit <sha>] [--out <folder>]
 *
 * It reads /version.json, opens the menu and the sign-in window, loads a campaign picture and a voice line and starts the
 * first NATS mission. `--commit` is the commit that was deployed; without it the version is only printed.
 *
 * It writes nothing to the site: the browser may send GET requests only, and analytics are blocked. Exit code 0 when all
 * passed, 1 when a check failed (the trace is in the output folder), 2 when the arguments are wrong.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { installedBrowser } from './installed-browser.mjs';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
const commit = option('--commit');
const out = resolve(option('--out') ?? 'test-results/smoke');
const address = args[0];
if (args.length !== 1 || !URL.canParse(address) || !/^https?:$/u.test(new URL(address).protocol) || (commit !== undefined && !/^[0-9a-f]{7,40}$/u.test(commit))) {
  console.error('Usage: node scripts/smoke-check.mjs <http(s) address> [--commit <sha, 7 to 40 digits>] [--out <folder>]');
  process.exit(2);
}
const at = (path) => new URL(path, address).href;

const browser = await chromium.launch({ executablePath: installedBrowser() });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, serviceWorkers: 'block' });
await context.tracing.start({ screenshots: true, snapshots: true });
let blocked = 0;
await context.route('**/*', (route) => {
  const request = route.request();
  if (request.method() === 'GET' && !/google-analytics|googletagmanager|cloudflareinsights/u.test(new URL(request.url()).hostname)) return route.fallback();
  blocked++;
  return route.abort();
});
const page = await context.newPage();

async function get(url, type) {
  const response = await context.request.get(url, { headers: { 'cache-control': 'no-cache' } });
  if (response.headers()['cf-mitigated']) throw new Error(`${url} answers with a bot challenge. Let this check through in the firewall rules.`);
  const got = response.headers()['content-type'] ?? 'no type';
  // A missing file comes back as the start page with status 200, so the type counts as well
  if (!response.ok() || !got.startsWith(type)) throw new Error(`${url} answers ${response.status()}, ${got}`);
  return response;
}

let assets = '';
const checks = [
  [
    'version',
    async () => {
      const deployed = await (await get(at('/version.json'), 'application/json')).json();
      if (commit && !deployed.commit?.startsWith(commit)) throw new Error(`commit ${deployed.commit} is live, expected ${commit}`);
      return `${deployed.version}, commit ${deployed.commit}${commit ? '' : ' (not compared)'}`;
    },
  ],
  [
    'menu',
    async () => {
      const response = await page.goto(at('/'));
      if (response?.headers()['cf-mitigated']) throw new Error('The home page answers with a bot challenge.');
      await page.locator('#campaign-selection-page .campaign-card').first().waitFor();
      return `${await page.locator('#campaign-selection-page .campaign-card').count()} campaigns`;
    },
  ],
  [
    'sign-in window',
    async () => {
      await page.locator('#user-account__login-btn').click();
      await page.locator('.oauth-section button').first().waitFor();
      return 'opens';
    },
  ],
  [
    'campaign picture',
    async () => {
      const url = await page.locator('.campaign-image img').first().evaluate((img) => new URL(img.dataset.src ?? img.src, location.href).href);
      const cut = url.indexOf('/assets/campaigns/');
      if (cut < 0) throw new Error(`The page shows ${url} instead of a campaign picture.`);
      assets = url.slice(0, cut);
      await get(`${assets}/assets/campaigns/nats/1/card.png`, 'image/');
      return `${assets}/assets/campaigns/nats/1/card.png`;
    },
  ],
  [
    'voice line',
    async () => {
      if (!assets) throw new Error('Not tried: the address of the campaign files is unknown.');
      const url = `${assets}/assets/campaigns/nats/1/intro-v2.mp3`;
      await get(url, 'audio/');
      return url;
    },
  ],
  [
    'first NATS mission',
    async () => {
      // No graphics card on a build machine: skip the page that asks about slow graphics
      await context.addCookies([{ name: 'sr-graphics', value: 'software', url: at('/') }]);
      await page.goto(at('/campaigns/nats/scenarios/nats-scenario1'));
      await page.locator('#app-shell-page').waitFor({ timeout: 90_000 });
      await page.locator('.mission-loading-screen').waitFor({ state: 'detached', timeout: 90_000 });
      return 'starts';
    },
  ],
];

let failed = 0;
for (const [name, run] of checks) {
  try {
    console.log(`ok    ${name}: ${await run()}`);
  } catch (error) {
    failed++;
    console.error(`FAIL  ${name}: ${error.message.split('\n')[0]}`);
  }
}
console.log(`${checks.length - failed} of ${checks.length} passed. ${blocked} request(s) blocked: everything but GET, and analytics.`);
if (failed) {
  mkdirSync(out, { recursive: true });
  await context.tracing.stop({ path: join(out, 'trace.zip') });
  console.error(`Trace: ${join(out, 'trace.zip')} (open it with: pnpm exec playwright show-trace <file>)`);
}
await browser.close();
process.exit(failed ? 1 : 0);
