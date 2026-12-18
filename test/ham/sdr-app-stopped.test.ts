/**
 * @file sdr-app-stopped - the SDR program with no radio running: where the simulated radio is offered the meter and the
 * numbers show dashes and the start control is marked; elsewhere the modelled readouts stay.
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { ScenarioManager } from '@app/scenario-manager';
import { type EngineDiagnostics, type SdrEngine, sdrEngine } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';

const q = <T extends HTMLElement = HTMLElement>(testId: string): T => document.querySelector<T>(`[data-testid="${testId}"]`)!;
let engine: SdrEngine;
let running = false;

function open(): HamSdrConsoleTab {
  document.body.innerHTML = '<div id="canvas-content"></div>';
  const { m } = harness(baseConfig());

  return new HamSdrConsoleTab(m, 'canvas-content');
}
const refresh = (): void => EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);

describe('SDR program with no radio running', () => {
  beforeEach(() => {
    running = false;
    engine = sdrEngine();
    vi.spyOn(engine, 'diagnostics').mockImplementation(
      () =>
        ({
          state: running ? 'running' : 'idle',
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
    vi.spyOn(engine, 'active', 'get').mockImplementation(() => running);
    vi.spyOn(engine, 'radio', 'get').mockImplementation(() => (running ? ({} as never) : null));
    vi.spyOn(engine, 'startSimulated').mockResolvedValue(undefined as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ScenarioManager.getInstance().settings.hamSimulatedRadio = undefined;
    document.body.innerHTML = '';
  });

  it('shows dashes and says so where the simulated radio is offered', () => {
    ScenarioManager.getInstance().settings.hamSimulatedRadio = { seed: 1 } as never;
    const tab = open();
    refresh();
    expect(q('ham-sdr-sdr-level').textContent).toContain('-- dBFS');
    expect(q('ham-sdr-sdr-level').textContent).not.toContain('dBm');
    expect(q('ham-sdr-sdr-audio').textContent).toContain('Radio stopped');
    expect(document.querySelector('.sdr-live-numbers')!.textContent).toContain('squelch --');
    tab.dispose();
  });

  it('keeps the modelled readouts where it is not offered', () => {
    const tab = open();
    refresh();
    expect(q('ham-sdr-sdr-level').textContent).toMatch(/dBm|S0 noise/u);
    expect(q('ham-sdr-sdr-level').textContent).not.toContain('-- dBFS');
    expect(document.querySelector('.sdr-live-numbers')!.textContent).not.toContain('squelch --');
    tab.dispose();
  });

  it('leaves the stopped state when the radio runs', () => {
    ScenarioManager.getInstance().settings.hamSimulatedRadio = { seed: 1 } as never;
    const tab = open();
    refresh();
    running = true;
    refresh();
    expect(q('ham-sdr-sdr-level').textContent).not.toContain('-- dBFS');
    expect(q('ham-sdr-sdr-audio').textContent).not.toContain('Radio stopped');
    tab.dispose();
  });
});
