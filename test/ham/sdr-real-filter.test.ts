/**
 * @file sdr-real-filter - the SDR program while the wideband engine runs: wide span buttons, and the receiver's own
 * filter width (broadcast FM) shown, with the narrow presets and the passband edges taken out of use.
 * The shared engine is the real SdrEngine with its state read-outs replaced; nothing is started.
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { SpectrumPanel } from '@app/ham/ui/panels/spectrum-panel';
import { hzToX } from '@app/ham/ui/sdr/sdr-math';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { type EngineDiagnostics, type SdrEngine, sdrEngine } from '@app/sdr/engine/engine-client';
import { wideSpans } from '@app/sdr/engine/engine-math';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';

const q = <T extends HTMLElement = HTMLElement>(testId: string): T => document.querySelector<T>(`[data-testid="${testId}"]`)!;
const maybe = (testId: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

const RATE_HZ = 8_000_000;
let running = false;
let engine: SdrEngine;

function fakeDiagnostics(): EngineDiagnostics {
  return {
    state: running ? 'running' : 'idle',
    message: '',
    info: null,
    continuity: null,
    dsp: null,
    fullScaleFraction: null,
    gains: { lnaDb: 16, vgaDb: 16, ampOn: false },
    scene: { hardwareEnabled: true, transmitters: [] },
    framesPerSecond: 0,
    longTasks: 0,
    longestTaskMs: 0,
    recoveries: 0,
    audio: null,
    audioOn: false,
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

/** Starts or stops the pretend engine and lets the program see the change. */
function setRunning(on: boolean): void {
  running = on;
  EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
}

function tuneBroadcastFm(m: ReturnType<typeof harness>['m']): void {
  q('ham-sdr-sdr-mode-FM').click();
  const input = q<HTMLInputElement>('ham-sdr-sdr-freq-input');
  input.value = '98.3';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(m.radio('sdr')?.vfoMHz).toBe(98.3);
}

describe('SDR program with the wideband engine', () => {
  beforeEach(() => {
    running = false;
    engine = sdrEngine();
    vi.spyOn(engine, 'diagnostics').mockImplementation(fakeDiagnostics);
    vi.spyOn(engine, 'active', 'get').mockImplementation(() => running);
    vi.spyOn(engine, 'radio', 'get').mockImplementation(() => (running ? ({} as never) : null));
    vi.spyOn(engine, 'config', 'get').mockImplementation(() => ({ sampleRateHz: RATE_HZ }) as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  describe('wide span buttons', () => {
    it('have no 4 MHz or Full button while the engine is idle', () => {
      const { tab } = open();
      const wide = wideSpans(RATE_HZ);
      expect(wide.length).toBeGreaterThan(0);
      for (const w of wide) {
        expect(maybe(`ham-sdr-sdr-span-${w.hz}`)).toBeNull();
      }
      tab.dispose();
    });

    it('appear while it runs, the last one named Full and spanning the whole usable band', () => {
      const { m, tab } = open();
      setRunning(true);
      const wide = wideSpans(RATE_HZ);
      const four = wide.find((w) => !w.full)!;
      const full = wide.find((w) => w.full)!;
      expect(four.hz).toBe(4_000_000);
      expect(q(`ham-sdr-sdr-span-${four.hz}`).textContent).toBe('4 MHz');
      expect(q(`ham-sdr-sdr-span-${full.hz}`).textContent).toBe('Full');
      expect(q(`ham-sdr-sdr-span-${full.hz}`).getAttribute('aria-label')).toContain('Whole usable band');
      expect(full.hz).toBeGreaterThan(4_000_000);
      expect(full.hz).toBeLessThanOrEqual(RATE_HZ);
      q(`ham-sdr-sdr-span-${full.hz}`).click();
      expect(m.radio('sdr')?.spanHz).toBe(full.hz);
      expect(q(`ham-sdr-sdr-span-${full.hz}`).getAttribute('aria-pressed')).toBe('true');
      expect(q(`ham-sdr-sdr-span-${four.hz}`).getAttribute('aria-pressed')).toBe('false');
      tab.dispose();
    });

    it('are removed when the engine stops, and a wide span falls back to 2 MHz', () => {
      const { m, tab } = open();
      setRunning(true);
      const full = wideSpans(RATE_HZ).find((w) => w.full)!;
      q(`ham-sdr-sdr-span-${full.hz}`).click();
      setRunning(false);
      for (const w of wideSpans(RATE_HZ)) {
        expect(maybe(`ham-sdr-sdr-span-${w.hz}`)).toBeNull();
      }
      expect(m.radio('sdr')?.spanHz).toBe(2_000_000);
      // The same update that found the engine stopped made the fall-back, and shows it
      expect(q('ham-sdr-sdr-span-readout').textContent).toBe('2 MHz');
      expect(q('ham-sdr-sdr-span-2000000').getAttribute('aria-pressed')).toBe('true');
      tab.dispose();
    });

    it('leave a span of 2 MHz or less alone when the engine stops', () => {
      const { m, tab } = open();
      q('ham-sdr-sdr-span-500000').click();
      setRunning(true);
      setRunning(false);
      expect(m.radio('sdr')?.spanHz).toBe(500_000);
      tab.dispose();
    });
  });

  describe('receiver using its own width (broadcast FM)', () => {
    it('shows 200 kHz (broadcast FM) and disables every narrow preset', () => {
      const { m, tab } = open();
      setRunning(true);
      tuneBroadcastFm(m);
      expect(q('ham-sdr-sdr-filter').textContent).toBe('200 kHz (broadcast FM)');
      for (const hz of [500, 2400, 3000, 6000, 9000, 12500, 15000, 25000]) {
        const b = q<HTMLButtonElement>(`ham-sdr-sdr-bw-${hz}`);
        expect(b.disabled, `preset ${hz}`).toBe(true);
        expect(b.getAttribute('aria-pressed')).toBe('false');
        expect(b.classList.contains('is-active')).toBe(false);
      }
      tab.dispose();
    });

    it('does not change the narrow setting when a disabled preset is clicked', () => {
      const { m, tab } = open();
      setRunning(true);
      tuneBroadcastFm(m);
      const before = m.radio('sdr')?.filterHz;
      q<HTMLButtonElement>('ham-sdr-sdr-bw-3000').click();
      expect(m.radio('sdr')?.filterHz).toBe(before);
      tab.dispose();
    });

    it('goes back to the plain chip and enabled presets when the engine stops', () => {
      const { m, tab } = open();
      setRunning(true);
      tuneBroadcastFm(m);
      setRunning(false);
      expect(q('ham-sdr-sdr-filter').textContent).not.toContain('broadcast FM');
      expect(q<HTMLButtonElement>('ham-sdr-sdr-bw-3000').disabled).toBe(false);
      tab.dispose();
    });

    it('uses the setting itself for a narrow-band channel while the engine runs', () => {
      const { m, tab } = open();
      setRunning(true);
      q('ham-sdr-sdr-mode-FM').click();
      const input = q<HTMLInputElement>('ham-sdr-sdr-freq-input');
      input.value = '146.52';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      q('ham-sdr-sdr-bw-12500').click();
      expect(m.radio('sdr')?.filterHz).toBe(12_500);
      expect(q('ham-sdr-sdr-filter').textContent).not.toContain('broadcast FM');
      expect(q<HTMLButtonElement>('ham-sdr-sdr-bw-12500').disabled).toBe(false);
      tab.dispose();
    });
  });

  describe('spectrum panel', () => {
    /** The spectrum panel behind the program, found through the program */
    function panelOf(tab: HamSdrConsoleTab): { drag_: { grab: string } | null } & SpectrumPanel {
      const app = (tab as unknown as { app_: { spectrum_: unknown } }).app_;

      return app.spectrum_ as never;
    }

    const press = (canvas: HTMLElement, x: number): void => {
      canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: x, clientY: 100, button: 0, bubbles: true, cancelable: true }));
    };

    function edgeX(m: ReturnType<typeof harness>['m'], canvas: HTMLCanvasElement, shownHz: number): number {
      const r = m.radio('sdr')!;
      const view = SpectrumPanel.viewOf(r);
      const tuned = Math.round(r.vfoMHz * 1e6);

      return hzToX(tuned - shownHz / 2, view, canvas.width);
    }

    it('shownFilterHz is the receiver width for broadcast FM and the setting otherwise', () => {
      const { m, tab } = open();
      const panel = panelOf(tab);
      setRunning(true);
      tuneBroadcastFm(m);
      expect(panel.shownFilterHz(m.radio('sdr')!)).toBe(200_000);
      setRunning(false);
      expect(panel.shownFilterHz(m.radio('sdr')!)).toBe(m.radio('sdr')!.filterHz);
      tab.dispose();
    });

    it('treats the passband edge as an edge handle normally', () => {
      const { m, tab } = open();
      q('ham-sdr-sdr-mode-FM').click();
      const input = q<HTMLInputElement>('ham-sdr-sdr-freq-input');
      input.value = '98.3';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      q('ham-sdr-sdr-span-100000').click();
      q('ham-sdr-sdr-bw-25000').click();
      const canvas = q<HTMLCanvasElement>('ham-spectrum-sdr-canvas');
      press(canvas, edgeX(m, canvas, 25_000));
      expect(panelOf(tab).drag_?.grab).toBe('low-edge');
      tab.dispose();
    });

    it('does not make the passband edge a handle while the receiver uses its own width', () => {
      const { m, tab } = open();
      setRunning(true);
      tuneBroadcastFm(m);
      const canvas = q<HTMLCanvasElement>('ham-spectrum-sdr-canvas');
      const before = m.radio('sdr')!.filterHz;
      press(canvas, edgeX(m, canvas, 200_000));
      expect(panelOf(tab).drag_?.grab).toBe('vfo');
      expect(m.radio('sdr')?.filterHz).toBe(before);
      tab.dispose();
    });

    it('ArrowUp and ArrowDown change the filter normally', () => {
      const { m, tab } = open();
      q('ham-sdr-sdr-bw-3000').click();
      const canvas = q<HTMLCanvasElement>('ham-spectrum-sdr-canvas');
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      expect(m.radio('sdr')?.filterHz).toBe(3100);
      tab.dispose();
    });

    it('ArrowUp and ArrowDown leave the hidden narrow filter alone while the receiver uses its own width', () => {
      const { m, tab } = open();
      setRunning(true);
      tuneBroadcastFm(m);
      const before = m.radio('sdr')!.filterHz;
      const canvas = q<HTMLCanvasElement>('ham-spectrum-sdr-canvas');
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(m.radio('sdr')?.filterHz).toBe(before);
      tab.dispose();
    });

    it('still tunes with ArrowRight while the receiver uses its own width', () => {
      const { m, tab } = open();
      setRunning(true);
      tuneBroadcastFm(m);
      const canvas = q<HTMLCanvasElement>('ham-spectrum-sdr-canvas');
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(Math.round((m.radio('sdr')?.vfoMHz ?? 0) * 1e6)).toBeGreaterThan(98_300_000);
      tab.dispose();
    });
  });
});
