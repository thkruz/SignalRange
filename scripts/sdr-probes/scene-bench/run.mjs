// One repetition in headed Brave. node scripts/sdr-probes/scene-bench/run.mjs --rep 1 [--blocks 3700] [--warmup 305]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, loadavg } from 'node:os';
import { chromium } from '@playwright/test';
import { prepareProfile } from '../prepare-profile.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const rep = arg('rep', '1');
const mode = arg('mode', 'scene'); // 'scene' (default) or 'fft-only'
const blocks = arg('blocks', '3700');
const warmup = arg('warmup', '305');
const here = new URL('.', import.meta.url).pathname.replace(/^\/(?<d>[A-Za-z]:)/u, '$<d>');
const out = 'C:/code/tmp/scene-bench';
const port = 3321;
const iso = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };
mkdirSync(out, { recursive: true });
const srv = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/result') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { writeFileSync(`${out}/${(url.searchParams.get('name') ?? 'r').replace(/[^a-z0-9]/giu, '')}.json`, Buffer.concat(chunks)); res.writeHead(204, iso).end(); });
    return;
  }
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!/^(dist\/)?[a-z-]+\.(html|js|wasm)$/u.test(name)) return res.writeHead(404).end();
  try {
    const file = name.startsWith('dist/') ? `${out}/${name}` : `${here}${name}`;
    res.writeHead(200, { 'Content-Type': TYPES[name.slice(name.lastIndexOf('.'))], 'Cache-Control': 'no-store', ...iso }).end(readFileSync(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => srv.listen(port, '127.0.0.1', r));
const context = await chromium.launchPersistentContext(prepareProfile(`${out}/profile`), {
  executablePath: 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  headless: false,
  args: ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
});
let code = 1;
try {
  const page = context.pages()[0] ?? (await context.newPage());
  for (const p of context.pages()) if (p !== page) await p.close();
  page.on('console', (m) => console.log('[page]', m.text().slice(0, 200)));
  await page.goto(`http://127.0.0.1:${port}/?mode=${mode}&rep=${rep}&blocks=${blocks}&warmup=${warmup}`);
  console.log('version', context.browser()?.version(), 'cpu', cpus()[0].model, 'load', loadavg());
  await page.waitForFunction(() => document.title === 'DONE' || document.title === 'FAILED', null, { timeout: 25 * 60_000 });
  const title = await page.title();
  console.log('title', title, (await page.textContent('#log')).slice(0, 300));
  code = title === 'DONE' ? 0 : 1;
  writeFileSync(`${out}/version.txt`, context.browser()?.version() ?? '');
} catch (e) { console.error('FAILED', String(e).slice(0, 400)); }
finally { await context.close(); srv.close(); }
process.exit(code);
