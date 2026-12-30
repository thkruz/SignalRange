// Drives the probe page in the installed browser with its own profile folder: a paced block producer, the DSP worker and the
// audio clock.
//   node scripts/sdr-probes/run.mjs [--seconds 600] [--dsp js|wasm|wasm-simd] [--isolated] [--browser brave|edge] [--out dir] [--name x]
import { chromium } from '@playwright/test';
import { prepareProfile } from './prepare-profile.mjs';
import { serve } from './server.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const seconds = Number(arg('seconds', '600'));
const isolated = process.argv.includes('--isolated');
const outDir = arg('out', 'C:/code/tmp/sdr-probes');
const port = Number(arg('port', '3311'));
const browserName = arg('browser', 'brave');
const srv = await serve(port, isolated, outDir);
const launch = browserName === 'edge' ? { channel: 'msedge' } : { executablePath: 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe' };
const profile = arg('profile', `${outDir}/profile-${browserName}`);
const context = await chromium.launchPersistentContext(prepareProfile(profile), { ...launch, headless: false, args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
const browser = context;
let code = 1;
try {
  const page = context.pages()[0] ?? (await context.newPage());
  // The saved profile restores the last run's tabs: close them so they do not pile up
  for (const p of context.pages()) if (p !== page) await p.close();
  page.on('console', (m) => console.log('[page]', m.text().slice(0, 300)));
  const q = new URLSearchParams({ seconds: String(seconds), rate: arg('rate', '8000000'), bytes: arg('bytes', '262144'), dsp: arg('dsp', 'js'), scene: arg('scene', 'both'), name: arg('name', 'synthetic') });
  await page.goto(`http://127.0.0.1:${port}/?${q}`);
  console.log('version', context.browser()?.version(), 'isolated', isolated);
  await page.click('#go');
  const budget = (seconds + 60) * 1000;
  await page.waitForFunction(() => document.title === 'DONE', null, { timeout: budget });
  console.log((await page.textContent('#log')).slice(-1500));
  code = 0;
} catch (e) {
  console.error('FAILED', String(e).slice(0, 500));
} finally {
  await browser.close();
  srv.close();
}
process.exit(code);
