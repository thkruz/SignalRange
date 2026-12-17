import { expect, test } from '../fixtures/test-fixtures';
import { openOpenBench, receiverSnr } from '../utils/bench-build-helpers';

/**
 * The wideband receiver engine (Phase 51 stages 1 and 2), exercised with its built-in test signal in place of a radio (a USB
 * radio cannot be driven from a test). The test signal is 8 MS/s of samples made in the I/O worker, with a strong tone
 * 1 MHz above the centre. It takes the same path as radio samples: I/O worker, block hand-off, WebAssembly DSP worker,
 * spectra to the page. The display must show the tone where it is, at 30 frames a second or better, with no long
 * main-thread tasks, and the continuity read-out must not claim more than a source without device counters can know.
 *
 * Stage 2: the test signal also carries a narrow FM station 500 kHz above the starting frequency. Tuned there, the
 * engine's own receiver must be the sound source (the simulated station's audio is set aside, not left playing), its
 * audio must reach the sound card without the buffer running dry or overflowing, tuning inside the received band must
 * not retune the hardware, and the one hardware retune of the run must be marked on the waterfall.
 */
test.use({ viewport: { width: 1366, height: 768 } });

test('the wideband engine draws its test signal and reports continuity', async ({ page }) => {
  await openOpenBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  await page.getByTestId('ham-bench-dev-laptop').dblclick();
  await page.getByRole('button', { name: 'Open SkyWatcher SDR' }).click();
  const engine = page.getByTestId('ham-engine');
  const status = page.getByTestId('ham-engine-status');
  const canvas = page.getByTestId('ham-spectrum-sdr-canvas');
  await expect(status).toContainText('Wideband receiver is off');
  await expect(page.getByTestId('ham-engine-stop')).toBeHidden();

  // Tune first: the engine centres on the tuned frequency, and the test tone sits 1 MHz above that
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('146.00');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await page.getByTestId('ham-engine-test').click();
  await expect(engine).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await expect(status).toContainText('Test signal');
  await expect(status).toContainText('8 MS/s');
  await expect(status).toContainText('Audio from this receiver');
  // Started on the centre the view needs: no retune follows the start
  await expect(engine).toHaveAttribute('data-retunes', '0');
  await expect(page.getByTestId('ham-engine-test')).toBeHidden();

  // Tune to the tone: the strongest thing on the display is within a few kilohertz of 147.000 MHz
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('147.00');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect.poll(async () => Math.abs(Number(await canvas.getAttribute('data-measured-peak-hz')) - 147_000_000), { timeout: 20000 }).toBeLessThan(5000);

  // Steady state: 30 frames a second or better from the engine, and the continuity read-out is filled in
  await expect.poll(async () => Number(await engine.getAttribute('data-fps')), { timeout: 20000 }).toBeGreaterThanOrEqual(30);
  await expect(engine).toHaveAttribute('data-verdict', 'no-loss-detected');
  await expect(page.getByTestId('ham-engine-verdict')).toContainText('no device counters');
  const detail = page.getByTestId('ham-engine-detail');
  await expect(detail).toContainText('Radio overruns');
  await expect(detail).toContainText('cannot be read');
  await expect(detail).toContainText('cannot be observed');
  await expect(detail).toContainText('0 blocks (0 samples)');
  await page.waitForTimeout(5000);
  expect(Number(await engine.getAttribute('data-fps'))).toBeGreaterThanOrEqual(30);
  expect(Number(await engine.getAttribute('data-long-tasks'))).toBe(0);
  await expect(detail).toContainText('0 blocks (0 samples)');

  // The one hardware retune so far (the view moved 1 MHz) is recorded by cause and marked on the waterfall
  await expect(engine).toHaveAttribute('data-retunes', '1');
  await expect(detail).toContainText('1 retune');
  await expect(detail).toContainText('Loss by this software');
  await expect(engine).toHaveAttribute('data-application-loss', 'false');
  await expect.poll(async () => Number(await canvas.getAttribute('data-break-marks')), { timeout: 10000 }).toBeGreaterThanOrEqual(1);

  // The FM station 500 kHz above the starting frequency: the engine's receiver demodulates it and owns the sound
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('146.50');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(engine).toHaveAttribute('data-channel', 'nfm', { timeout: 15000 });
  await expect(engine).toHaveAttribute('data-audio-state', 'playing', { timeout: 15000 });
  await expect(page.getByTestId('ham-sdr-sdr-audio-start')).toHaveText('Stop audio');
  await expect(detail).toContainText('146.500 MHz NFM');
  const framesBefore = Number(await engine.getAttribute('data-audio-frames'));
  await page.waitForTimeout(6000);
  expect(Number(await engine.getAttribute('data-audio-frames')) - framesBefore).toBeGreaterThan(5 * 44_100);
  expect(Number(await engine.getAttribute('data-audio-underruns'))).toBe(0);
  expect(Number(await engine.getAttribute('data-audio-overruns'))).toBe(0);
  const occupancy = Number(await engine.getAttribute('data-audio-occupancy-ms'));
  expect(occupancy).toBeGreaterThan(20);
  expect(occupancy).toBeLessThan(100);
  const latency = Number(await engine.getAttribute('data-latency-ms'));
  expect(latency).toBeGreaterThan(0);
  expect(latency).toBeLessThan(150);
  // Tuning inside the received band moved the receiver only: still one hardware retune
  await expect(engine).toHaveAttribute('data-retunes', '1');
  expect(Number(await engine.getAttribute('data-fps'))).toBeGreaterThanOrEqual(30);
  expect(Number(await engine.getAttribute('data-long-tasks'))).toBe(0);

  // Stop audio silences the receiver and nothing else takes over; Start audio brings it back
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(engine).toHaveAttribute('data-channel', '', { timeout: 10000 });
  await expect(page.getByTestId('ham-sdr-sdr-audio-start')).toHaveText('Start audio');
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(engine).toHaveAttribute('data-channel', 'nfm', { timeout: 10000 });
  await expect(engine).toHaveAttribute('data-audio-state', 'playing', { timeout: 10000 });
  expect(Number(await engine.getAttribute('data-audio-underruns'))).toBe(0);

  // Stop: the simulated station's picture comes back and the engine can be started again
  await page.getByTestId('ham-engine-stop').click();
  await expect(engine).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
  await expect(status).toContainText('Wideband receiver is off');
  await expect.poll(async () => await canvas.getAttribute('data-measured-peak-hz'), { timeout: 10000 }).toBe('');
  await page.getByTestId('ham-engine-test').click();
  await expect(engine).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await page.getByTestId('ham-engine-stop').click();
  await expect(engine).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
});
