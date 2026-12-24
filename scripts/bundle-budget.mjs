/**
 * Size budget of the production build. Run after `pnpm run build`: `pnpm run bundle:budget`.
 *
 * Two measures. The entry file is what every visitor waits for before the first menu; it was 9.5 MB when it held every
 * campaign. The first download is every script a real browser asks for on the home page before a campaign is chosen; it
 * was 6.7 MB while built-in plugins brought the mission code along at start.
 * When one goes over budget, a menu file or a plugin most likely imports mission code: import it through
 * `src/mission-runtime` or `src/campaigns/campaign-loader.ts`, or give the plugin `loadWith: 'mission'`. Raise a budget
 * only with a reason in the commit.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const ENTRY_BUDGET = 2_600_000;
const FIRST_LOAD_BUDGET = 2_800_000;
const FIRST_DOWNLOAD_BUDGET = 3_000_000;
/** The page counts as loaded when it has asked for no new script for this long, ms */
const QUIET_MS = 3000;

const dist = resolve(process.argv[2] ?? 'dist');
let html;
try {
  html = readFileSync(join(dist, 'index.html'), 'utf8');
} catch {
  console.error(`No index.html in ${dist}. Run pnpm run build first.`);
  process.exit(2);
}
if (html.includes('sourceMappingURL=data') || readFileSync(join(dist, /src="\/?(main[^"]*\.js)"/u.exec(html)?.[1] ?? 'main.js'), 'utf8').includes('webpack/runtime/hot')) {
  console.error('This is a development build. Run pnpm run build first.');
  process.exit(2);
}

const measure = (file) => ({ file, raw: statSync(join(dist, file)).size, gzip: gzipSync(readFileSync(join(dist, file))).length });
const files = [...html.matchAll(/(?:src|href)="\/?([^"]+\.(?:js|css))"/gu)].map((m) => m[1]).filter((f) => !f.includes('//'));
const sizes = files.map(measure);
const entry = sizes.find((s) => s.file.startsWith('main'));
if (!entry) {
  console.error('No main*.js in index.html.');
  process.exit(2);
}

/** Brave, Chrome or Edge as installed, else the browser Playwright brings */
function launch() {
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean);
  const apps = ['BraveSoftware/Brave-Browser/Application/brave.exe', 'Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'];
  const executablePath = apps.flatMap((app) => roots.map((root) => join(root, app))).find((path) => existsSync(path));
  return chromium.launch({ executablePath });
}

/** The scripts the home page asks for, from a browser with an empty cache. Requests to other hosts are blocked. */
async function firstDownload() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const server = createServer((request, response) => {
    let path = join(dist, new URL(request.url, 'http://localhost').pathname);
    if (path === join(dist, '/')) path = join(dist, 'index.html');
    if (!path.startsWith(dist) || !existsSync(path) || !statSync(path).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader('content-type', types[extname(path)] ?? 'application/octet-stream');
    createReadStream(path).pipe(response);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const scripts = new Set();
    let lastAt = Date.now();
    await page.route(
      (url) => url.origin !== origin,
      (route) => route.abort()
    );
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (!request.url().startsWith(origin) || !pathname.endsWith('.js')) return;
      scripts.add(pathname.slice(1));
      lastAt = Date.now();
    });
    await page.goto(origin);
    // Without the menu the number would mean nothing
    await page.locator('.campaign-card').first().waitFor({ timeout: 30_000 });
    while (Date.now() - lastAt < QUIET_MS) await page.waitForTimeout(250);
    return [...scripts].map(measure);
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
  }
}

const first = await firstDownload();
const sum = (list) => list.reduce((total, s) => total + s.raw, 0);
const checks = [
  ['entry file', entry.raw, ENTRY_BUDGET],
  ['all scripts and styles in index.html', sum(sizes), FIRST_LOAD_BUDGET],
  [`first download, ${first.length} script(s) before a campaign is chosen`, sum(first), FIRST_DOWNLOAD_BUDGET],
];
for (const s of [...sizes, ...first.filter((f) => !files.includes(f.file))]) console.log(`${s.file}: ${s.raw} bytes, ${s.gzip} gzip`);
let isOver = false;
for (const [name, size, budget] of checks) {
  isOver ||= size > budget;
  console.log(`${size > budget ? 'OVER ' : 'ok   '} ${name}: ${size} of ${budget} bytes`);
}
process.exit(isOver ? 1 : 0);
