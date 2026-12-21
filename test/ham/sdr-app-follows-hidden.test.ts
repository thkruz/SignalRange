/**
 * @file sdr-app-follows-hidden - the radio follows the SDR program's tuning while the program is not on screen.
 * The spectrum panel passes the tuning to the engine only on the frames it paints, and it paints nothing while the
 * learner is at the bench. A tune made just before leaving the program stayed on the old frequency (an e2e spec saw the
 * receiver on 146.55 MHz NFM with the program showing 99.1 MHz), so the program's own updates pass it on as well.
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { ScenarioManager } from '@app/scenario-manager';
import { type EngineDiagnostics, type SdrEngine, sdrEngine } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';

let engine: SdrEngine;

describe('SDR program update while hidden', () => {
  beforeEach(() => {
    engine = sdrEngine();
    vi.spyOn(engine, 'diagnostics').mockImplementation(
      () =>
        ({
          state: 'running',
          message: '',
          info: null,
          continuity: null,
          dsp: { receiver: { active: true, powerDbfs: -60 }, scene: { transmitters: [] } },
          gains: { lnaDb: 16, vgaDb: 16, ampOn: false },
          scene: { hardwareEnabled: true, transmitters: [] },
          audio: null,
          audioOn: false,
          latency: null,
          vfo: null,
        }) as unknown as EngineDiagnostics
    );
    vi.spyOn(engine, 'active', 'get').mockImplementation(() => true);
    vi.spyOn(engine, 'radio', 'get').mockImplementation(() => ({}) as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ScenarioManager.getInstance().settings.hamSimulatedRadio = undefined;
    document.body.innerHTML = '';
  });

  it('tells the running engine where the program is tuned although nothing is painted', () => {
    ScenarioManager.getInstance().settings.hamSimulatedRadio = { seed: 1 } as never;
    const follow = vi.spyOn(engine, 'follow').mockImplementation(() => undefined);
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const { m } = harness(baseConfig());
    const tab = new HamSdrConsoleTab(m, 'canvas-content');
    // The render loop is running (so the panel does not paint on the update itself) but paints nothing: no width
    EventBus.getInstance().emit(Events.DRAW, 16);
    follow.mockClear();
    EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
    // jsdom has no layout: the program has no width, as when another tab is open
    expect(follow).toHaveBeenCalled();
    const s = follow.mock.calls.at(-1)![0];
    expect(s.tunedHz).toBeGreaterThan(0);
    expect(s.view.spanHz).toBeGreaterThan(0);
    tab.dispose();
  });
});
