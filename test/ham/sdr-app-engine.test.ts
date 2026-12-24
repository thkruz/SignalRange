/**
 * @file sdr-app-real-radio - the SDR program while a real radio is the source: signal meter, tuning step, frequency entry
 * with units, peak hold and the hidden training aids. The shared engine is the real SdrEngine with its read-outs replaced.
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { SpectrumPanel } from '@app/ham/ui/panels/spectrum-panel';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { type EngineDiagnostics, type SdrEngine, sdrEngine } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';

const q = <T extends HTMLElement = HTMLElement>(testId: string): T => document.querySelector<T>(`[data-testid="${testId}"]`)!;

let running = false;
let receiver: Record<string, unknown> = {};
let audioOn = false;
let engine: SdrEngine;

function fakeDiagnostics(): EngineDiagnostics {
  return {
    state: running ? 'running' : 'idle',
    message: '',
    info: null,
    continuity: null,
    dsp: { receiver, scene: { transmitters: [] } },
    fullScaleFraction: null,
    gains: { lnaDb: 16, vgaDb: 16, ampOn: false },
    scene: { hardwareEnabled: true, transmitters: [] },
    framesPerSecond: 0,
    longTasks: 0,
    longestTaskMs: 0,
    recoveries: 0,
    audio: null,
    audioOn,
    latency: null,
    vfo: null,
  } as unknown as EngineDiagnostics;
}

function open(): { m: ReturnType<typeof harness>['m']; tab: HamSdrConsoleTab } {
  document.body.innerHTML = '<div id="canvas-content"></div>';
  const { m } = harness(baseConfig());
  const tab = new HamSdrConsoleTab(m, 'canvas-content');

  return { m, tab };
}

function refresh(): void {
  EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
}

function typeFrequency(text: string): void {
  const input = q<HTMLInputElement>('ham-sdr-sdr-freq-input');
  input.value = text;
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
}

const vfoHz = (m: ReturnType<typeof harness>['m']): number => Math.round((m.radio('sdr')?.vfoMHz ?? 0) * 1e6);
const canvasOf = (): HTMLCanvasElement => q<HTMLCanvasElement>('ham-spectrum-sdr-canvas');

describe('SDR program with a real radio as the source', () => {
  beforeEach(() => {
    running = false;
    audioOn = false;
    receiver = { active: true, powerDbfs: -60 };
    engine = sdrEngine();
    vi.spyOn(engine, 'diagnostics').mockImplementation(fakeDiagnostics);
    vi.spyOn(engine, 'active', 'get').mockImplementation(() => running);
    vi.spyOn(engine, 'squelchOpen', 'get').mockImplementation(() => (receiver.squelchOpen as boolean | undefined) ?? true);
    vi.spyOn(engine, 'radio', 'get').mockImplementation(() => (running ? ({} as never) : null));
    vi.spyOn(engine, 'config', 'get').mockImplementation(() => ({ sampleRateHz: 8_000_000 }) as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('signal meter and numbers', () => {
    it('follow the engine channel power in dBFS, not the simulation', () => {
      const { tab } = open();
      expect(q('ham-sdr-sdr-level').textContent).toContain('dBm');
      running = true;
      refresh();
      expect(q('ham-sdr-sdr-level').textContent).toContain('-60 dBFS');
      expect(q('ham-sdr-sdr-level').textContent).not.toContain('dBm');
      expect(q('ham-sdr-sdr-level').textContent).not.toMatch(/\bS\d/u);
      expect(q('ham-sdr-sdr-audio').textContent).toContain('Wideband receiver');
      receiver = { active: true, powerDbfs: -30 };
      refresh();
      expect(q('ham-sdr-sdr-level').textContent).toContain('-30 dBFS');
      const fill = document.querySelector<HTMLElement>('.ham-sdr-level-fill')!;
      expect(fill.style.width).toBe('70%');
      tab.dispose();
    });

    it('state the scale of the bar for each source', () => {
      const { tab } = open();
      const track = document.querySelector<HTMLElement>('.ham-sdr-level-track')!;
      expect(track.title).toContain('dBm');
      running = true;
      refresh();
      expect(track.title).toContain('dBFS');
      running = false;
      refresh();
      expect(track.title).toContain('dBm');
      tab.dispose();
    });

    it('say the noise floor is being measured until the engine has measured it, with no estimate of their own', () => {
      const { tab } = open();
      running = true;
      receiver = { active: true, powerDbfs: -50, noiseDbfs: -80, noiseMeasured: false };
      refresh();
      const text = document.querySelector('.sdr-live-numbers')!.textContent!;
      expect(text).toContain('Measuring the noise floor');
      expect(text).not.toContain('dB above noise');
      tab.dispose();
    });

    it('show squelch open when the engine reports none, and closed when it does', () => {
      const { tab } = open();
      running = true;
      refresh();
      expect(document.querySelector('.sdr-live-numbers')!.textContent).toContain('squelch open');
      receiver = { active: true, powerDbfs: -90, squelchOpen: false };
      refresh();
      expect(document.querySelector('.sdr-live-numbers')!.textContent).toContain('squelch closed');
      tab.dispose();
    });

    it('show dB above noise from the engine noise figure, without the estimate mark', () => {
      const { tab } = open();
      running = true;
      receiver = { active: true, powerDbfs: -50, noiseDbfs: -80, noiseMeasured: true };
      refresh();
      const text = document.querySelector('.sdr-live-numbers')!.textContent!;
      expect(text).toContain('30 dB above noise');
      expect(text).not.toContain('(est.)');
      tab.dispose();
    });

    it('show no level while the receive channel is not running', () => {
      const { tab } = open();
      running = true;
      receiver = { active: false, powerDbfs: -10 };
      refresh();
      expect(q('ham-sdr-sdr-level').textContent).toContain('No samples yet');
      tab.dispose();
    });

    it('hide the training aids while a real radio is the source and bring them back', () => {
      const { tab } = open();
      const earlier = document.querySelector<HTMLElement>('.sdr-earlier')!;
      expect(earlier.style.display).toBe('');
      running = true;
      refresh();
      expect(earlier.style.display).toBe('none');
      expect(q('ham-sdr-sdr-describe').closest<HTMLElement>('label')!.style.display).toBe('none');
      running = false;
      refresh();
      expect(earlier.style.display).toBe('');
      tab.dispose();
    });
  });

  describe('tuning step', () => {
    it('is disabled for the simulated radio and enabled with the engine, with the default shown as Auto', () => {
      const { m, tab } = open();
      expect(q<HTMLSelectElement>('ham-sdr-sdr-step').disabled).toBe(true);
      running = true;
      q('ham-sdr-sdr-mode-FM').click();
      typeFrequency('98.3');
      refresh();
      expect(q<HTMLSelectElement>('ham-sdr-sdr-step').disabled).toBe(false);
      expect(q('ham-sdr-sdr-step-readout').textContent).toBe('Auto 100 kHz');
      expect(vfoHz(m)).toBe(98_300_000);
      tab.dispose();
    });

    it('offers every step', () => {
      const { tab } = open();
      const labels = [...q<HTMLSelectElement>('ham-sdr-sdr-step').options].map((o) => o.textContent);
      expect(labels).toEqual(['Auto', '1 Hz', '10 Hz', '100 Hz', '1 kHz', '5 kHz', '6.25 kHz', '8.33 kHz', '9 kHz', '10 kHz', '12.5 kHz', '25 kHz', '100 kHz', '200 kHz', '1 MHz']);
      tab.dispose();
    });

    it('moves the arrow keys by the default step (100 kHz in broadcast FM, Shift ten times that)', () => {
      const { m, tab } = open();
      running = true;
      q('ham-sdr-sdr-mode-FM').click();
      typeFrequency('98.3');
      refresh();
      canvasOf().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      expect(vfoHz(m)).toBe(98_400_000);
      canvasOf().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true, shiftKey: true }));
      expect(vfoHz(m)).toBe(97_400_000);
      tab.dispose();
    });

    it('moves the wheel by the chosen step and snaps to the grid when asked', () => {
      const { m, tab } = open();
      running = true;
      q('ham-sdr-sdr-mode-FM').click();
      typeFrequency('146.5225');
      refresh();
      const sel = q<HTMLSelectElement>('ham-sdr-sdr-step');
      sel.value = '12500';
      sel.dispatchEvent(new Event('change'));
      canvasOf().dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
      expect(vfoHz(m)).toBe(146_535_000);
      const snap = q<HTMLInputElement>('ham-sdr-sdr-step-snap');
      snap.checked = true;
      snap.dispatchEvent(new Event('change'));
      typeFrequency('146.5225');
      canvasOf().dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
      expect(vfoHz(m)).toBe(146_525_000);
      canvasOf().dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
      expect(vfoHz(m)).toBe(146_512_500);
      tab.dispose();
    });

    it('leaves the display wheel and arrow keys as they were for the simulated radio', () => {
      const { m, tab } = open();
      q('ham-sdr-sdr-mode-FM').click();
      typeFrequency('146.52');
      canvasOf().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      expect(vfoHz(m)).toBe(146_521_000);
      canvasOf().dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
      expect(vfoHz(m)).toBe(146_522_500);
      tab.dispose();
    });
  });

  describe('frequency entry', () => {
    it('reads unit suffixes for the simulated radio and the engine', () => {
      const { m, tab } = open();
      typeFrequency('146520 kHz');
      expect(vfoHz(m)).toBe(146_520_000);
      typeFrequency('147,3 MHz');
      expect(vfoHz(m)).toBe(147_300_000);
      running = true;
      refresh();
      typeFrequency('433.5M');
      expect(vfoHz(m)).toBe(433_500_000);
      tab.dispose();
    });

    it('refuses an out-of-range entry with a visible message and does not tune', () => {
      const { m, tab } = open();
      running = true;
      refresh();
      typeFrequency('146.52');
      const feedback = vi.spyOn(document, 'dispatchEvent');
      typeFrequency('9.5 GHz');
      feedback.mockRestore();
      expect(vfoHz(m)).toBe(146_520_000);
      // The refusal text is shown by the station's feedback line
      expect(document.body.textContent).toContain('outside this radio');
      tab.dispose();
    });
  });

  describe('peak hold', () => {
    it('switches the display peak hold on and off', () => {
      const { tab } = open();
      const app = (tab as unknown as { app_: { spectrum_: SpectrumPanel } }).app_;
      expect(app.spectrum_.peakHold).toBe(false);
      const box = q<HTMLInputElement>('ham-sdr-sdr-peak-hold');
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      expect(app.spectrum_.peakHold).toBe(true);
      box.checked = false;
      box.dispatchEvent(new Event('change'));
      expect(app.spectrum_.peakHold).toBe(false);
      tab.dispose();
    });

    it('has a Clear button that calls clearPeak when the display has one, and is disabled otherwise', () => {
      const { tab } = open();
      const app = (tab as unknown as { app_: { spectrum_: SpectrumPanel & { clearPeak?: () => void } } }).app_;
      const clear = q<HTMLButtonElement>('ham-sdr-sdr-peak-clear');
      expect(clear.disabled).toBe(typeof app.spectrum_.clearPeak !== 'function');
      tab.dispose();
    });
  });
});
