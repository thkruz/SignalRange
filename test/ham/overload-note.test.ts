/**
 * @file overload-note - the overload warning beside the RF gain slider and on the spectrum: same threshold as the
 * status line, held for a second, spoken once
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { OVERLOAD_THRESHOLD } from '@app/ham/engine-reading';
import { OVERLOAD_HOLD_MS, OverloadNote } from '@app/ham/ui/bench/overload-note';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { ScenarioManager } from '@app/scenario-manager';
import { sdrEngine } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';

const q = (testId: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
const isOn = (el: Element): boolean => el.classList.contains('is-on');

describe('the overload note', () => {
  it('holds for a second, so a level near the threshold does not flicker, and is spoken once', () => {
    const n = new OverloadNote();
    const spoken: string[] = [];
    let last = n.status.textContent;
    const sync = (advice: string | null, t: number, running = true): boolean => {
      n.sync(advice, running, t);
      if (n.status.textContent !== last) spoken.push((last = n.status.textContent) ?? '');

      return isOn(n.atGain) && isOn(n.onSpectrum);
    };
    expect(last).toBe('');
    expect(sync(null, 0)).toBe(false);
    for (let t = 100; t < 3000; t += 200) expect(sync(t % 400 === 100 ? 'Lower the tuner gain.' : null, t)).toBe(true);
    expect(sync(null, 2900 + OVERLOAD_HOLD_MS - 1)).toBe(true);
    expect(sync(null, 2900 + OVERLOAD_HOLD_MS)).toBe(false);
    expect(spoken).toEqual(['Overload. Lower the tuner gain.', 'The overload is over.']);
    // A stopped receiver has no overload to hold
    expect(sync('Lower the tuner gain.', 9000)).toBe(true);
    expect(sync(null, 9001, false)).toBe(false);
  });
});

describe('the overload note in the SDR program', () => {
  let fraction: number | null = null;
  let now = 5000;

  beforeEach(() => {
    const engine = sdrEngine();
    const scenario = ScenarioManager.getInstance();
    vi.spyOn(scenario, 'settings', 'get').mockReturnValue({ ...scenario.settings, hamSimulatedRadio: { seed: 1 } } as never);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(engine, 'active', 'get').mockReturnValue(true);
    vi.spyOn(engine, 'source', 'get').mockReturnValue('rtlsdr');
    vi.spyOn(engine, 'radioKind', 'get').mockReturnValue('rtlsdr');
    const real = engine.diagnostics.bind(engine);
    vi.spyOn(engine, 'diagnostics').mockImplementation(() => ({ ...real(), state: 'running', fullScaleFraction: fraction }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('shows beside the gain slider and on the spectrum when the status line says Overload', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    const read = (value: number): boolean[] => {
      fraction = value;
      now += 2000;
      EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);

      return [document.querySelector('[data-overload="true"]') !== null, isOn(q('ham-overload-gain')), isOn(q('ham-overload-spectrum'))];
    };
    expect(read(OVERLOAD_THRESHOLD)).toEqual([false, false, false]);
    expect(read(OVERLOAD_THRESHOLD * 1.01)).toEqual([true, true, true]);
    expect(q('ham-sdr-sdr-gain').closest('label')?.contains(q('ham-overload-gain'))).toBe(true);
    expect(q('ham-overload-spectrum').closest('.sdr-main')).not.toBeNull();
    // Words and a sign, not color alone, and one place only for the screen reader
    for (const place of ['gain', 'spectrum']) {
      expect(q(`ham-overload-${place}`).textContent).toBe('Overload. Lower the tuner gain.');
      expect(q(`ham-overload-${place}`).querySelector('svg')).not.toBeNull();
      expect(q(`ham-overload-${place}`).getAttribute('aria-hidden')).toBe('true');
    }
    expect(q('ham-overload-status').textContent).toBe('Overload. Lower the tuner gain.');
    expect(read(0)).toEqual([false, false, false]);
    tab.dispose();
  });
});
