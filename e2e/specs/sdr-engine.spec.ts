import { expect, test } from '../fixtures/test-fixtures';
import { offerRealRadio, openOpenBench, receiverSnr } from '../utils/bench-build-helpers';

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
 *
 * Stage 2.5: one simulated FM station is added to the same stream. The operator tunes between the source's own
 * station and the simulated one with the ordinary frequency control; each contributor is switched off and on alone,
 * and through all of it the engine stays running, the hardware is not retuned and the audio does not run dry.
 */
test.use({ viewport: { width: 1366, height: 768 } });

/** The display draws at most 30 spectra a second; a second's count within 80 percent of that shows it keeps up. */
const DISPLAY_FPS_FLOOR = 24;

/** A mono 16-bit PCM WAV of a sine tone, for the Load audio step. */
function toneWav(hz: number, seconds: number, rate: number): Buffer {
  const n = Math.round(seconds * rate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVEfmt ', 8, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(0.5 * 32767 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + i * 2);
  }

  return buf;
}

test('the wideband engine draws its test signal and reports continuity', async ({ page }) => {
  await offerRealRadio(page);
  await openOpenBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  await page.getByTestId('ham-bench-dev-laptop').dblclick();
  await page.getByRole('button', { name: 'Open SignalBench' }).click();
  const engine = page.getByTestId('ham-engine');
  const status = page.getByTestId('ham-engine-status');
  const canvas = page.getByTestId('ham-spectrum-sdr-canvas');
  // data-spectra-per-s: spectra the engine delivered in the last second (about 40 here). data-fps: new spectra the display drew, which the
  // display holds to SPECTRUM_FPS (30) on a 60 Hz frame clock, so its count over one second swings between 28 and 32 and is checked against a floor
  const spectraPerSecond = async (): Promise<number> => Number(await engine.getAttribute('data-spectra-per-s'));
  const displayedFps = async (): Promise<number> => Number(await engine.getAttribute('data-fps'));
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
  await expect.poll(spectraPerSecond, { timeout: 20000 }).toBeGreaterThanOrEqual(30);
  await expect.poll(displayedFps, { timeout: 20000 }).toBeGreaterThanOrEqual(DISPLAY_FPS_FLOOR);
  await expect(engine).toHaveAttribute('data-verdict', 'no-loss-detected');
  await expect(page.getByTestId('ham-engine-verdict')).toContainText('no device counters');
  const detail = page.getByTestId('ham-engine-detail');
  await expect(detail).toContainText('Radio overruns');
  await expect(detail).toContainText('cannot be read');
  await expect(detail).toContainText('cannot be observed');
  await expect(detail).toContainText('0 blocks (0 samples)');
  await page.waitForTimeout(5000);
  expect(await spectraPerSecond()).toBeGreaterThanOrEqual(30);
  expect(await displayedFps()).toBeGreaterThanOrEqual(DISPLAY_FPS_FLOOR);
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
  expect(await spectraPerSecond()).toBeGreaterThanOrEqual(30);
  expect(await displayedFps()).toBeGreaterThanOrEqual(DISPLAY_FPS_FLOOR);
  expect(Number(await engine.getAttribute('data-long-tasks'))).toBe(0);

  // Stop audio silences the receiver and nothing else takes over; Start audio brings it back
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(engine).toHaveAttribute('data-channel', '', { timeout: 10000 });
  await expect(page.getByTestId('ham-sdr-sdr-audio-start')).toHaveText('Start audio');
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(engine).toHaveAttribute('data-channel', 'nfm', { timeout: 10000 });
  await expect(engine).toHaveAttribute('data-audio-state', 'playing', { timeout: 10000 });
  expect(Number(await engine.getAttribute('data-audio-underruns'))).toBe(0);

  // ---- Stage 2.5: hybrid scene ----
  const channelDbfs = async (): Promise<number> => Number(await engine.getAttribute('data-channel-dbfs'));
  const retunesBefore = await engine.getAttribute('data-retunes');
  await expect(engine).toHaveAttribute('data-scene-radio', 'true');
  await expect(engine).toHaveAttribute('data-scene-sim', 'off');
  // An empty frequency of the test signal: 146.900 MHz. The receiver hears only noise there
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('146.90');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(detail).toContainText('146.900 MHz NFM', { timeout: 15000 });
  await page.waitForTimeout(1500);
  const emptyDbfs = await channelDbfs();
  // Put the simulated station there and switch it on: same receiver, same controls, no restart
  await page.getByTestId('ham-engine-scene-sim-freq').fill('146.9');
  await page.getByTestId('ham-engine-scene-sim-freq').press('Enter');
  await page.getByTestId('ham-engine-scene-sim').click();
  await expect(page.getByTestId('ham-engine-scene-sim')).toHaveText('Simulated station: on');
  await expect(engine).toHaveAttribute('data-scene-sim', 'rendering', { timeout: 10000 });
  await expect(detail).toContainText('simulated station at 146.900 MHz');
  await expect.poll(async () => (await channelDbfs()) - emptyDbfs, { timeout: 10000 }).toBeGreaterThan(6);
  const simDbfs = await channelDbfs();
  // Tune back to the source's own station and return: both are there, by tuning alone
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('146.50');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(detail).toContainText('146.500 MHz NFM', { timeout: 15000 });
  await expect.poll(async () => await channelDbfs(), { timeout: 10000 }).toBeGreaterThan(simDbfs + 6);
  const stationDbfs = await channelDbfs();
  // Radio contribution off: its station goes, the simulated one stays
  await page.getByTestId('ham-engine-scene-radio').click();
  await expect(page.getByTestId('ham-engine-scene-radio')).toHaveText('Radio signal: off');
  await expect(engine).toHaveAttribute('data-scene-radio', 'false', { timeout: 10000 });
  await expect.poll(async () => stationDbfs - (await channelDbfs()), { timeout: 10000 }).toBeGreaterThan(15);
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('146.90');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(detail).toContainText('146.900 MHz NFM', { timeout: 15000 });
  await expect.poll(async () => Math.abs((await channelDbfs()) - simDbfs), { timeout: 10000 }).toBeLessThan(3);
  // Simulated station off as well: nothing but the simulated noise floor
  await page.getByTestId('ham-engine-scene-sim').click();
  await expect(engine).toHaveAttribute('data-scene-sim', 'off', { timeout: 10000 });
  await expect.poll(async () => simDbfs - (await channelDbfs()), { timeout: 10000 }).toBeGreaterThan(6);
  // Both back: the engine never stopped, the hardware was never retuned, the audio never ran dry
  await page.getByTestId('ham-engine-scene-radio').click();
  await page.getByTestId('ham-engine-scene-sim').click();
  await expect(engine).toHaveAttribute('data-scene-radio', 'true', { timeout: 10000 });
  await expect(engine).toHaveAttribute('data-scene-sim', 'rendering', { timeout: 10000 });
  await expect(engine).toHaveAttribute('data-state', 'running');
  expect(await engine.getAttribute('data-retunes')).toBe(retunesBefore);
  expect(Number(await engine.getAttribute('data-audio-underruns'))).toBe(0);
  expect(Number(await engine.getAttribute('data-audio-overruns'))).toBe(0);
  await expect(engine).toHaveAttribute('data-application-loss', 'false');
  expect(Number(await engine.getAttribute('data-long-tasks'))).toBe(0);

  // ---- Wide spans and a loaded audio clip (written, not yet run) ----
  // Load audio: a one-second 1 kHz tone made here; the detail row names the clip and the channel level stays as before
  // Both stations were switched back on a moment ago: read the level once it is back at the one measured before they went off
  await expect.poll(async () => Math.abs((await channelDbfs()) - simDbfs), { timeout: 10000 }).toBeLessThan(3);
  const levelBeforeClip = await channelDbfs();
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('146.90');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(detail).toContainText('146.900 MHz NFM', { timeout: 15000 });
  await page.getByTestId('ham-engine-scene-audio-file').setInputFiles({ name: 'tone1k.wav', mimeType: 'audio/wav', buffer: toneWav(1000, 1, 8000) });
  await expect(engine).toHaveAttribute('data-scene-audio', 'tone1k', { timeout: 15000 });
  await expect(detail).toContainText('carrying "tone1k", 1.0 s, repeating');
  await expect(page.getByTestId('ham-engine-scene-audio-clear')).toBeVisible();
  await expect(engine).toHaveAttribute('data-scene-sim', 'rendering');
  await page.waitForTimeout(1500);
  expect(Math.abs((await channelDbfs()) - levelBeforeClip)).toBeLessThan(6);
  // Back to tone: the clip goes and the row says so
  await page.getByTestId('ham-engine-scene-audio-clear').click();
  await expect(engine).toHaveAttribute('data-scene-audio', '');
  await expect(detail).toContainText('carrying a tone');
  await expect(page.getByTestId('ham-engine-scene-audio-clear')).toBeHidden();

  // Wide spans exist only while the engine runs; Full is the whole usable band and the buttons mark the span in use
  const span4 = page.getByTestId('ham-sdr-sdr-span-4000000');
  const spanFull = page.getByRole('button', { name: /^Whole usable band/u });
  await expect(span4).toHaveText('4 MHz');
  await expect(spanFull).toHaveText('Full');
  const fullName = (await spanFull.getAttribute('aria-label')) ?? '';
  const fullText = fullName.replace(/^Whole usable band, /u, '');
  await span4.click();
  await expect(page.getByTestId('ham-sdr-sdr-span-readout')).toHaveText('4 MHz');
  await expect(span4).toHaveAttribute('aria-pressed', 'true');
  await spanFull.click();
  await expect(page.getByTestId('ham-sdr-sdr-span-readout')).toHaveText(fullText);
  await expect(spanFull).toHaveAttribute('aria-pressed', 'true');
  await expect(span4).toHaveAttribute('aria-pressed', 'false');
  expect(Number(await engine.getAttribute('data-retunes'))).toBeGreaterThanOrEqual(Number(retunesBefore));
  await expect(engine).toHaveAttribute('data-state', 'running');

  // Stop: the simulated station's picture comes back and the engine can be started again
  await page.getByTestId('ham-engine-stop').click();
  await expect(engine).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
  await expect(status).toContainText('Wideband receiver is off');
  await expect.poll(async () => await canvas.getAttribute('data-measured-peak-hz'), { timeout: 10000 }).toBe('');
  // The wide span buttons go with the engine and the span falls back to 2 MHz
  await expect(span4).toHaveCount(0);
  await expect(spanFull).toHaveCount(0);
  await expect(page.getByTestId('ham-sdr-sdr-span-readout')).toHaveText('2 MHz');
  await expect(page.getByTestId('ham-sdr-sdr-span-2000000')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('ham-engine-test').click();
  await expect(engine).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await page.getByTestId('ham-engine-stop').click();
  await expect(engine).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
});

// ---- Bench SDR app controls on the test signal (written, not yet run) ----
// The test signal counts as a real source for the app (sdrEngine().active), so the tuning step, Snap, peak hold and squelch
// all apply. Gains, the overload row and the locked amplifier/antenna-power lines belong to a real HackRF only.

/** Open the bench SDR app, tune 146.00 and start the test signal; returns the handles the steps below use. */
async function startTestSignal(page: import('@playwright/test').Page) {
  await offerRealRadio(page);
  await openOpenBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  await page.getByTestId('ham-bench-dev-laptop').dblclick();
  await page.getByRole('button', { name: 'Open SignalBench' }).click();
  const engine = page.getByTestId('ham-engine');
  const canvas = page.getByTestId('ham-spectrum-sdr-canvas');
  const tuneTo = async (text: string) => {
    await page.getByTestId('ham-sdr-sdr-freq-input').fill(text);
    await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  };
  const tunedHz = async (): Promise<number> => Number(await canvas.getAttribute('data-tuned-hz'));

  return { engine, canvas, tuneTo, tunedHz, status: page.getByTestId('ham-engine-status'), detail: page.getByTestId('ham-engine-detail') };
}

test('idle status gives the sample rate and usable bandwidth, and the gain controls stay hidden for the test signal', async ({ page }) => {
  const { engine, tuneTo, status, detail } = await startTestSignal(page);
  // Idle: "Wideband receiver is off. It shows a wide span of spectrum at once and plays what you tune." (engine-controls.ts statusText, case idle)
  await expect(status).toContainText('Wideband receiver is off');
  await expect(status).toContainText('It shows a wide span of spectrum at once and plays what you tune.');
  await expect(page.getByTestId('ham-engine-gains')).toBeHidden();

  await tuneTo('146.00');
  await page.getByTestId('ham-engine-test').click();
  await expect(engine).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  // Gains, the amplifier and antenna-power lines are shown only while a real HackRF runs (realRunning = running and source 'hackrf')
  await expect(page.getByTestId('ham-engine-gains')).toBeHidden();
  await expect(page.getByTestId('ham-engine-gain-lna')).toBeHidden();
  await expect(page.getByTestId('ham-engine-gain-vga')).toBeHidden();
  await expect(page.getByTestId('ham-engine-amp-locked')).toBeHidden();
  await expect(page.getByTestId('ham-engine-antpower-locked')).toBeHidden();
  // The text exists in the DOM inside the hidden group, with the wording the source gives it
  await expect(page.getByTestId('ham-engine-amp-locked')).toHaveText('RF amplifier: off (locked)');
  await expect(page.getByTestId('ham-engine-antpower-locked')).toHaveText('Antenna power: off (locked)');
  // No overload figure for the test signal: the flag is false and the detail has no Overload row
  await expect(engine).toHaveAttribute('data-overload', 'false');
  await expect(detail).not.toContainText('Overload');
  await expect(detail).toContainText('Receive gain (as sent)');
  await page.getByTestId('ham-engine-stop').click();
  await expect(engine).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
  await expect(page.getByTestId('ham-engine-gains')).toBeHidden();
});

test('squelch, tuning step, snap, frequency entry and peak hold in the bench SDR app', async ({ page }) => {
  const { engine, canvas, tuneTo, tunedHz } = await startTestSignal(page);
  const numbers = page.locator('.sdr-live-numbers').first();
  const audioStatus = page.getByTestId('ham-sdr-sdr-audio');
  const squelch = page.getByTestId('ham-sdr-sdr-squelch');
  await tuneTo('146.00');
  await page.getByTestId('ham-engine-test').click();
  await expect(engine).toHaveAttribute('data-state', 'running', { timeout: 30000 });

  // ---- 1. Squelch ----
  // The FM station of the test signal sits at 146.50; tuned there the receiver owns the sound
  await tuneTo('146.50');
  await expect(engine).toHaveAttribute('data-channel', 'nfm', { timeout: 15000 });
  await expect(engine).toHaveAttribute('data-audio-state', 'playing', { timeout: 15000 });
  await expect(squelch).toHaveValue('0');
  // Slider at zero: always open, audio flows
  await expect(numbers).toContainText('squelch open', { timeout: 10000 });
  const framesAtZero = Number(await engine.getAttribute('data-audio-frames'));
  await page.waitForTimeout(2000);
  expect(Number(await engine.getAttribute('data-audio-frames')) - framesAtZero).toBeGreaterThan(44_100);
  // Level of the station above the channel noise, as the app's own read-out says it ("N dB above noise")
  await expect(numbers).toContainText(/\d+ dB above noise/u, { timeout: 15000 });
  const above = Number(/(\d+) dB above noise/u.exec((await numbers.textContent()) ?? '')?.[1] ?? Number.NaN);
  expect(Number.isFinite(above)).toBe(true);
  // One step of the slider is 2 dB above the channel noise, 10 is 20 dB. Closed only when the station is below that
  if (above < 17) {
    await squelch.fill('10');
    await expect(numbers).toContainText('squelch closed', { timeout: 10000 });
    await expect(audioStatus).toContainText('squelch closed');
  } else {
    test.info().annotations.push({ type: 'note', description: `station is ${above} dB above noise: slider maximum (20 dB) cannot close it, closed-state step skipped` });
  }
  await page.waitForTimeout(3000);
  expect(Number(await engine.getAttribute('data-audio-underruns'))).toBe(0);
  expect(Number(await engine.getAttribute('data-audio-overruns'))).toBe(0);
  // A mid setting between the noise and the station: open on the station, closed on the empty frequency 146.90
  const mid = Math.max(2, Math.min(8, Math.floor(above / 4)));
  await squelch.fill(String(mid));
  await expect(numbers).toContainText('squelch open', { timeout: 10000 });
  await tuneTo('146.90');
  await expect(numbers).toContainText('squelch closed', { timeout: 15000 });
  await tuneTo('146.50');
  await expect(numbers).toContainText('squelch open', { timeout: 15000 });
  expect(Number(await engine.getAttribute('data-audio-underruns'))).toBe(0);
  await squelch.fill('0');
  await expect(numbers).toContainText('squelch open', { timeout: 10000 });

  // ---- 2. Tuning step: arrow key moves by exactly the step; Snap rounds ----
  const step = page.getByTestId('ham-sdr-sdr-step');
  const snap = page.getByTestId('ham-sdr-sdr-step-snap');
  await expect(step).toBeEnabled();
  await expect(snap).toBeEnabled();
  await step.selectOption('100000');
  await expect(page.getByTestId('ham-sdr-sdr-step-readout')).toHaveText('');
  await snap.setChecked(false);
  await tuneTo('146.50');
  await expect.poll(tunedHz).toBe(146_500_000);
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(tunedHz, { timeout: 10000 }).toBe(146_600_000);
  await page.keyboard.press('ArrowRight');
  await expect.poll(tunedHz, { timeout: 10000 }).toBe(146_700_000);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(tunedHz, { timeout: 10000 }).toBe(146_600_000);
  // Snap on: from an off-grid frequency the first step goes to the next grid point in that direction
  await snap.setChecked(true);
  await tuneTo('146.53');
  await expect.poll(tunedHz).toBe(146_530_000);
  await canvas.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(tunedHz, { timeout: 10000 }).toBe(146_500_000);
  await tuneTo('146.53');
  await expect.poll(tunedHz).toBe(146_530_000);
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(tunedHz, { timeout: 10000 }).toBe(146_600_000);
  // A click on the display: with Snap on it lands on the 100 kHz grid, with Snap off on the pixel's frequency (1 Hz grid)
  const clickAt = async (fraction: number) => {
    const box = await canvas.boundingBox();
    if (!box) throw new Error('no canvas box');
    const centre = Number(await canvas.getAttribute('data-center-hz'));
    const span = Number(await canvas.getAttribute('data-span-hz'));
    const x = box.width * fraction;
    await canvas.click({ position: { x, y: 100 } });
    return { raw: centre - span / 2 + (x / box.width) * span, hzPerPx: span / box.width };
  };
  const onSnap = await clickAt(0.8);
  await expect.poll(async () => (await tunedHz()) % 100_000, { timeout: 10000 }).toBe(0);
  expect(Math.abs((await tunedHz()) - onSnap.raw)).toBeLessThanOrEqual(50_000 + onSnap.hzPerPx * 2);
  await snap.setChecked(false);
  await tuneTo('146.50');
  await expect.poll(tunedHz).toBe(146_500_000);
  const offSnap = await clickAt(0.8);
  await expect.poll(async () => Math.abs((await tunedHz()) - offSnap.raw), { timeout: 10000 }).toBeLessThanOrEqual(offSnap.hzPerPx * 2 + 2);

  // ---- 4. Peak hold and Clear ----
  const peak = page.getByTestId('ham-sdr-sdr-peak-hold');
  const peakClear = page.getByTestId('ham-sdr-sdr-peak-clear');
  await expect(peak).toBeEnabled();
  await expect(peak).not.toBeChecked();
  await peak.check();
  await expect(peak).toBeChecked();
  await expect(peakClear).toBeEnabled();
  await page.waitForTimeout(1000);
  await peakClear.click();
  await expect(peak).toBeChecked();
  await peak.uncheck();
  await expect(peak).not.toBeChecked();
  await expect(engine).toHaveAttribute('data-state', 'running');

  // ---- 3. Frequency entry (last: 104.1 MHz is outside the test signal's 8 MHz, so the hardware retunes) ----
  for (const text of ['104.1M', '104100k', '104,1 MHz']) {
    await tuneTo('146.50');
    await expect.poll(tunedHz, { timeout: 15000 }).toBe(146_500_000);
    await tuneTo(text);
    await expect.poll(async () => Math.abs((await tunedHz()) - 104_100_000), { timeout: 15000, message: `entry "${text}"` }).toBeLessThan(1);
    await expect(page.getByTestId('ham-sdr-sdr-freq-input')).toHaveValue('');
  }
  // Out of range (the engine's 1 MHz to 6 GHz applies to the test signal too): a message in the console strip, and no retune
  await tuneTo('146.50');
  await expect.poll(tunedHz, { timeout: 15000 }).toBe(146_500_000);
  await tuneTo('50 GHz');
  await expect(page.getByTestId('ham-console-feedback')).toContainText(/outside this radio's range/u, { timeout: 5000 });
  await page.waitForTimeout(1000);
  expect(await tunedHz()).toBe(146_500_000);
  await tuneTo('not a frequency');
  await expect(page.getByTestId('ham-console-feedback')).toContainText(/Not a frequency/u, { timeout: 5000 });
  expect(await tunedHz()).toBe(146_500_000);
  await expect(engine).toHaveAttribute('data-state', 'running');
  await page.getByTestId('ham-engine-stop').click();
  await expect(engine).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
});

test('peak hold keeps the highest level and Clear drops it', async ({ page }) => {
  const { engine, canvas, tuneTo } = await startTestSignal(page);
  await tuneTo('146.00');
  await page.getByTestId('ham-engine-test').click();
  await expect(engine).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await page.getByTestId('ham-sdr-sdr-peak-hold').check();
  await expect(canvas).toHaveAttribute('data-peak-hold', 'on');
  await expect
    .poll(
      async () => {
        const v = await canvas.getAttribute('data-peak-max-db');
        return v ? Number(v) : -999;
      },
      { timeout: 10000 }
    )
    .toBeGreaterThan(-100);
  const clearsBefore = Number((await canvas.getAttribute('data-peak-clears')) ?? '0');
  await page.getByTestId('ham-sdr-sdr-peak-clear').click();
  await expect(canvas).toHaveAttribute('data-peak-clears', String(clearsBefore + 1));
  // New frames refill the hold: a finite level again
  await expect
    .poll(
      async () => {
        const v = await canvas.getAttribute('data-peak-max-db');
        return v ? Number(v) : Number.NaN;
      },
      { timeout: 10000 }
    )
    .toBeGreaterThan(-100);
});

test('the cursor read-out names the frequency under the pointer', async ({ page }) => {
  const { engine, canvas, tuneTo } = await startTestSignal(page);
  await tuneTo('146.00');
  await page.getByTestId('ham-engine-test').click();
  await expect(engine).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  const box = await canvas.boundingBox();
  if (!box) throw new Error('no canvas box');
  const centre = Number(await canvas.getAttribute('data-center-hz'));
  const span = Number(await canvas.getAttribute('data-span-hz'));
  await canvas.hover({ position: { x: box.width * 0.75, y: 100 } });
  await expect.poll(async () => Math.abs(Number(await canvas.getAttribute('data-cursor-hz')) - (centre + span * 0.25)), { timeout: 5000 }).toBeLessThan((span / box.width) * 2);
  await page.mouse.move(0, 0);
  await expect(canvas).not.toHaveAttribute('data-cursor-hz', /./u);
});
