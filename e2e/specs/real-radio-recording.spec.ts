import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '../fixtures/test-fixtures';
import { offerRealRadio, openOpenBench, receiverSnr } from '../utils/bench-build-helpers';

/**
 * A real radio behind the SDR program, exercised with a recording in place of the hardware (a USB radio cannot be
 * driven from a test). The recording is a frequency-modulated carrier 250 kHz above its centre frequency, written here
 * as a SigMF pair in the HackRF sample format. Playing it must replace the simulated picture with the measured one,
 * show the signal well above the noise once the program is tuned to the carrier, and give the simulated station back
 * on disconnect.
 */
test.use({ viewport: { width: 1366, height: 768 } });

const FS = 2_048_000;
const CENTRE_HZ = 146_000_000;
const CARRIER_OFFSET_HZ = 250_000;

function writeRecording(): { meta: string; data: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sr-real-radio-'));
  const n = FS / 2;
  const bytes = new Int8Array(2 * n);
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    const ph = 2 * Math.PI * CARRIER_OFFSET_HZ * t - (2500 / 1000) * Math.cos(2 * Math.PI * 1000 * t);
    // Carrier at half scale plus a little noise so the spectrum has a floor
    bytes[2 * i] = Math.round(64 * Math.cos(ph) + 4 * (Math.random() - 0.5));
    bytes[2 * i + 1] = Math.round(64 * Math.sin(ph) + 4 * (Math.random() - 0.5));
  }
  const data = join(dir, 'carrier.sigmf-data');
  const meta = join(dir, 'carrier.sigmf-meta');
  writeFileSync(data, Buffer.from(bytes.buffer));
  writeFileSync(
    meta,
    JSON.stringify({
      global: { 'core:datatype': 'ci8', 'core:sample_rate': FS, 'core:version': '1.0.0', 'core:description': 'synthetic FM carrier for the real-radio test' },
      captures: [{ 'core:sample_start': 0, 'core:frequency': CENTRE_HZ }],
      annotations: [],
    })
  );

  return { meta, data };
}

test('a recording plays through the SDR program in place of the simulated station', async ({ page }) => {
  const rec = writeRecording();
  await offerRealRadio(page);
  await openOpenBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  await page.getByTestId('ham-bench-dev-laptop').dblclick();
  await page.getByRole('button', { name: 'Open SignalBench' }).click();
  const status = page.getByTestId('ham-real-status');
  await expect(status).toContainText('No real radio attached');
  await expect(page.getByTestId('ham-real-disconnect')).toBeHidden();

  // Only one of the two files: refused in plain words, nothing attached
  await page.getByTestId('ham-real-recording-files').setInputFiles([rec.meta]);
  await expect(status).toContainText('No real radio attached');

  await page.getByTestId('ham-real-recording-files').setInputFiles([rec.meta, rec.data]);
  await expect(status).toContainText('Recording: carrier', { timeout: 15000 });
  await expect(status).toContainText('Receiving only, uncalibrated');
  await expect(status).toContainText('Hardware centre 146.000 MHz');
  await expect(page.getByTestId('ham-real-connect')).toBeHidden();
  await expect(page.getByTestId('ham-real-disconnect')).toBeVisible();

  // Tune the program to the carrier: the level in the receive filter rises far above the noise
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('146.25');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect
    .poll(
      async () => {
        const m = /Signal (-?\d+) dBFS, noise (-?\d+) dBFS/u.exec((await status.textContent()) ?? '');

        return m ? Number(m[1]) - Number(m[2]) : null;
      },
      { timeout: 20000 }
    )
    .toBeGreaterThan(20);

  // Away from the carrier the filter holds only noise
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('145.80');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect
    .poll(
      async () => {
        const m = /Signal (-?\d+) dBFS, noise (-?\d+) dBFS/u.exec((await status.textContent()) ?? '');

        return m ? Number(m[1]) - Number(m[2]) : null;
      },
      { timeout: 20000 }
    )
    .toBeLessThan(10);

  await page.getByTestId('ham-real-disconnect').click();
  await expect(status).toContainText('No real radio attached');
  await expect(page.getByTestId('ham-real-recording')).toBeVisible();
});
