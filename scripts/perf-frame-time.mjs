/**
 * p95 frame time of C1 mission 1 and C6 mission 1 with the processor slowed down. A local report, not a CI gate.
 *
 *   PUBLIC_ASSETS_BASE_URL= pnpm run build:e2e
 *   node scripts/perf-frame-time.mjs [--port 3190] [--slow 4] [--seconds 20] [--out file.json]
 *
 * Run it with no other browser test on the machine. It needs a graphics card: SR_BROWSER names the Chromium browser
 * (default: the installed Brave). It serves dist-e2e/ itself.
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const root = fileURLToPath(new URL('..', import.meta.url));
const port = arg('port', '3190');
const slow = Number(arg('slow', '4'));
const seconds = Number(arg('seconds', '20'));
const base = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, ['scripts/e2e/serve-dist.mjs', '--port', port, '--dir', 'dist-e2e'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
process.on('exit', () => server.kill());

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/index.html`).then((r) => r.ok).catch(() => false)) return;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`No server at ${base}. Is dist-e2e/ built?`);
}

/** Frame intervals over `seconds`, while the arrow keys turn the view (a still 3D picture may draw nothing new). */
async function measure(page) {
  await page.evaluate(() => {
    const frames = [];
    let last = 0;
    window.__frames = frames;
    const step = (now) => {
      if (window.__frames !== frames) return;
      if (last) frames.push(now - last);
      last = now;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const end = Date.now() + seconds * 1000;
  for (let i = 0; Date.now() < end; i++) {
    const key = i % 2 ? 'ArrowLeft' : 'ArrowRight';
    await page.keyboard.down(key);
    await page.waitForTimeout(700);
    await page.keyboard.up(key);
    await page.waitForTimeout(300);
  }
  const frames = await page.evaluate(() => {
    const done = window.__frames;
    window.__frames = null;
    return done;
  });
  frames.sort((a, b) => a - b);
  const at = (q) => Number(frames[Math.min(frames.length - 1, Math.floor(q * frames.length))].toFixed(1));
  return { frames: frames.length, medianMs: at(0.5), p95Ms: at(0.95), worstMs: at(1) };
}

async function scene(browser, name, path, seated) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, baseURL: base });
  if (seated) await context.addCookies([{ name: 'sr-start', value: 'seated', url: base }]);
  const page = await context.newPage();
  await page.addInitScript(() => Object.assign(window, { AUTO_CLOSE_DIALOGS: true, UNLOCK_ALL_SCENARIOS: true }));
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: slow });

  const opened = Date.now();
  await page.goto(path);
  const start = page.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true });
  await start.waitFor({ timeout: 180000 });
  const loadSeconds = Number(((Date.now() - opened) / 1000).toFixed(1));
  await start.click();
  // Let the models, textures and shaders arrive before the clock starts
  await page.waitForTimeout(30000);
  const view = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'no WebGL 2',
      canvases: [...document.querySelectorAll('canvas')].filter((c) => c.clientWidth > 600).length,
      seat: document.querySelector('.station-room')?.getAttribute('data-seat') ?? null,
    };
  });
  const result = { name, loadSeconds, ...view, ...(await measure(page)) };
  await context.close();
  return result;
}

await waitForServer();
const browser = await chromium.launch({
  executablePath: process.env.SR_BROWSER ?? 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const report = {
  date: new Date().toISOString().slice(0, 10),
  machine: { cpu: cpus()[0].model.trim(), threads: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30) },
  slowdown: slow,
  seconds,
  scenes: [],
};
try {
  for (const [name, path, seated] of [
    ['C1 mission 1, operations room (3D)', '/campaigns/nats/scenarios/nats-scenario1', false],
    ['C1 mission 1, at the computer', '/campaigns/nats/scenarios/nats-scenario1', true],
    ['C6 mission 1, training camp (3D)', '/campaigns/frontline/scenarios/frontline-scenario1', false],
  ]) {
    const result = await scene(browser, name, path, seated).catch((error) => ({ name, error: String(error).split('\n')[0] }));
    report.scenes.push(result);
    console.log(JSON.stringify(result));
  }
} finally {
  await browser.close();
  server.kill();
}
const out = arg('out');
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report.machine), `slowdown ${slow}x`);
process.exit(report.scenes.some((s) => s.error) ? 1 : 0);
