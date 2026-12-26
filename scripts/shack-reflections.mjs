/**
 * Saves what the metal in the radio shack reflects, for browsers that build shaders one by one (`savedReflections` in
 * src/campaigns/ham-sdr/site3d/shack-scene.ts).
 *
 *   node scripts/shack-reflections.mjs http://127.0.0.1:4401
 *
 * The address serves an e2e build. Run it again after a change to the shack's room or light, and after an update of
 * three.js (the name of the file has its revision). Edge, because Brave adds noise to pictures that a page reads back.
 */
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { DataUtils, REVISION } from 'three';

const address = process.argv[2];
if (!address) throw new Error('Give the address of an e2e build');
const OUT = `public/cctv/ham/shack/reflections-r${REVISION}.hdr`;

/** Radiance RGBE with run length encoding, first row of the picture first */
function toHdr(width, height, halves) {
  const chunks = [Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`)];
  for (let y = 0; y < height; y++) {
    const planes = [0, 1, 2, 3].map(() => new Uint8Array(width));
    for (let x = 0; x < width; x++) {
      const rgb = [0, 1, 2].map((c) => Math.max(0, DataUtils.fromHalfFloat(halves[(y * width + x) * 4 + c])));
      const most = Math.max(...rgb);
      if (!Number.isFinite(most)) throw new Error('a value is not a number');
      if (most < 1e-32) continue;
      const power = Math.floor(Math.log2(most)) + 1;
      for (const c of [0, 1, 2]) planes[c][x] = Math.min(255, Math.floor((rgb[c] * 256) / 2 ** power));
      planes[3][x] = power + 128;
    }
    const row = [2, 2, width >> 8, width & 255];
    for (const plane of planes) {
      for (let x = 0; x < width; ) {
        const runAt = (i) => {
          let n = 1;
          while (i + n < width && n < 127 && plane[i + n] === plane[i]) n++;

          return n;
        };
        const run = runAt(x);
        if (run > 3) {
          row.push(128 + run, plane[x]);
          x += run;
        } else {
          let n = 1;
          while (x + n < width && n < 128 && runAt(x + n) <= 3) n++;
          row.push(n, ...plane.subarray(x, x + n));
          x += n;
        }
      }
    }
    chunks.push(Buffer.from(row));
  }

  return Buffer.concat(chunks);
}

const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const taken = new Promise((done, fail) => {
    setTimeout(() => fail(new Error('the shack took no reflections in 90 s')), 90_000).unref();
    void page.exposeFunction('__reflectionsTaken', (width, height, text) => done({ width, height, text }));
  });
  await page.addInitScript(() => {
    window.__saveReflections = (renderer, target) => {
      const { width, height } = target;
      const halves = new Uint16Array(width * height * 4);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, halves);
      const bytes = new Uint8Array(halves.buffer);
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      window.__reflectionsTaken(width, height, btoa(text));
    };
  });
  await page.goto(`${address}/campaigns/ham-sdr/scenarios/ham-sdr-sandbox`);
  const { width, height, text } = await taken;
  const bytes = Buffer.from(text, 'base64');
  const halves = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
  if (!halves.some((v, i) => i % 4 < 3 && v !== 0)) throw new Error('the reflections are black');
  const file = toHdr(width, height, halves);
  writeFileSync(OUT, file);
  console.log(`${OUT}: ${width} x ${height}, ${(file.length / 1e6).toFixed(1)} MB`);
} finally {
  await browser.close();
}
