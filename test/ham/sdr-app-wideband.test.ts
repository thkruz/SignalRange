/**
 * @file sdr-app-wideband - SignalBench with the simulated wideband receiver: start, switching receivers, gains, the
 * controls that move nothing, the frequency correction and the slow-computer message. The engine is stubbed.
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import type { HamStationConfig } from '@app/ham/ham-station-config';
import { HamStationManager } from '@app/ham/ham-station-manager';
import { SLOW_TEXT } from '@app/ham/hardware/engine-controls';
import { receiverOnScreen } from '@app/ham/ui/bench3d/bench-screen';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { ScenarioManager } from '@app/scenario-manager';
import { type EngineDiagnostics, type SdrEngine, sdrEngine } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, type Harness, harness } from './manager/harness';

vi.mock('@app/sdr/engine/sim/sim-programme-loader', () => ({ loadSceneProgramme: (scene: unknown) => Promise.resolve({ scene, clip: null }) }));

const config = (): HamStationConfig =>
  baseConfig({
    devices: [
      { id: 'laptop', kind: 'laptop', label: 'Laptop', location: 'bench', powered: true },
      { id: 'sdr', kind: 'sdr', label: 'Wideband SDR', location: 'bench', profileId: 'wideband-sdr', powered: true, radio: { vfoMHz: 98, mode: 'WFM', lnaDb: 24, vgaDb: 20 } },
      { id: 'dongle', kind: 'sdr', label: 'USB SDR', location: 'bench', profileId: 'usb-sdr', powered: true, radio: { vfoMHz: 98, mode: 'WFM' } },
      { id: 'usb', kind: 'usb-cable', label: 'USB cable', location: 'bench' },
    ],
    connections: [],
  });

const q = <T extends HTMLElement = HTMLElement>(testId: string): T => document.querySelector<T>(`[data-testid="${testId}"]`)!;
const refresh = (): void => EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
const link = (a: string, ap: string, b: string, bp: string) => ({ type: 'connect', a: { deviceId: a, portId: ap }, b: { deviceId: b, portId: bp } }) as const;

let engine: SdrEngine;
let source: 'hackrf' | 'rtlsdr' | null;
let slow: boolean;
let gains: { lnaDb: number; vgaDb: number; ampOn: boolean };
let h: Harness;
let tab: HamSdrConsoleTab;

function open(withDongle = false): void {
  document.body.innerHTML = '<div id="canvas-content"></div>';
  h = harness(config());
  h.actOk(link('usb', 'a', 'laptop', 'usb1'));
  h.actOk(link('sdr', 'usb', 'usb', 'b'));
  if (withDongle) h.actOk(link('dongle', 'usb', 'laptop', 'usb2'));
  tab = new HamSdrConsoleTab(h.m, 'canvas-content');
  tab.show?.('laptop');
  refresh();
}

describe('SignalBench with the simulated wideband receiver', () => {
  beforeEach(() => {
    source = null;
    slow = false;
    gains = { lnaDb: 16, vgaDb: 16, ampOn: false };
    ScenarioManager.getInstance().settings.hamSimulatedRadio = { seed: 1 } as never;
    engine = sdrEngine();
    vi.spyOn(engine, 'diagnostics').mockImplementation(
      () =>
        ({
          state: source ? 'running' : 'idle',
          message: '',
          info: null,
          continuity: null,
          dsp: null,
          gains,
          scene: { hardwareEnabled: true, transmitters: [] },
          audio: null,
          audioOn: false,
          latency: null,
          vfo: null,
          fullScaleFraction: null,
          framesPerSecond: 0,
          longTasks: 0,
          longestTaskMs: 0,
          simCost: source ? { sceneMs: 40, frontendMs: 5, blockMs: 32.8, slow } : null,
        }) as unknown as EngineDiagnostics
    );
    vi.spyOn(engine, 'state', 'get').mockImplementation(() => (source ? 'running' : 'idle'));
    vi.spyOn(engine, 'source', 'get').mockImplementation(() => source as never);
    vi.spyOn(engine, 'gains', 'get').mockImplementation(() => gains);
    vi.spyOn(engine, 'active', 'get').mockImplementation(() => source !== null);
    vi.spyOn(engine, 'simulated', 'get').mockImplementation(() => source !== null);
    vi.spyOn(engine, 'radio', 'get').mockImplementation(() => (source ? ({} as never) : null));
    vi.spyOn(engine, 'startSimulated').mockResolvedValue(undefined as never);
    vi.spyOn(engine, 'stop').mockImplementation((() => {
      source = null;
    }) as never);
    vi.spyOn(engine, 'setGains').mockImplementation(((w: { lnaDb?: number; vgaDb?: number }) => {
      gains = { ...gains, ...w };

      return gains;
    }) as never);
    vi.spyOn(engine, 'setSimPpm').mockImplementation((() => undefined) as never);
    vi.spyOn(engine, 'follow').mockImplementation((() => undefined) as never);
  });
  afterEach(() => {
    tab.dispose();
    vi.restoreAllMocks();
    HamStationManager.destroy();
    ScenarioManager.getInstance().settings.hamSimulatedRadio = undefined;
    document.body.innerHTML = '';
  });

  it('starts the wideband model at 4 MS/s with the station gains and correction', async () => {
    open();
    await vi.waitFor(() => expect(engine.startSimulated).toHaveBeenCalled(), { timeout: 5000 });
    const [, , params, , gesture, , model, ppm] = vi.mocked(engine.startSimulated).mock.calls[0] as unknown[];
    expect(params).toMatchObject({ sampleRateHz: 4_000_000, lnaGainDb: 24, vgaGainDb: 20 });
    expect([gesture, model, ppm]).toEqual([false, 'hackrf', 0]);
  });

  it('stops the old model and starts the new one when another receiver is picked', async () => {
    open(true);
    await vi.waitFor(() => expect(engine.startSimulated).toHaveBeenCalledTimes(1), { timeout: 5000 });
    source = 'hackrf';
    refresh();
    const pick = document.querySelector<HTMLSelectElement>('#ham-sdr-app-device')!;
    pick.value = 'dongle';
    pick.dispatchEvent(new Event('change'));
    refresh();
    expect(engine.stop).toHaveBeenCalled();
    await vi.waitFor(() => expect(engine.startSimulated).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(vi.mocked(engine.startSimulated).mock.calls[1]?.[6]).toBe('rtlsdr');
  });

  it('shows the picked receiver on the laptop screen of the bench', () => {
    open(true);
    const parts = [
      { id: 'dongle', kind: 'sdr', isOn: true },
      { id: 'sdr', kind: 'sdr', isOn: true },
    ] as unknown as Parameters<typeof receiverOnScreen>[0];
    for (const id of ['sdr', 'dongle', 'sdr']) {
      const pick = document.querySelector<HTMLSelectElement>('#ham-sdr-app-device')!;
      pick.value = id;
      pick.dispatchEvent(new Event('change'));
      expect(receiverOnScreen(parts)?.id).toBe(id);
    }
  });

  it('saves the LNA and VGA sliders with the station', () => {
    open();
    source = 'hackrf';
    refresh();
    expect(q('ham-engine-gains').hidden).toBe(false);
    const lna = q<HTMLInputElement>('ham-engine-gain-lna');
    lna.value = '32';
    lna.dispatchEvent(new Event('input'));
    expect(h.m.radio('sdr')).toMatchObject({ lnaDb: 32, vgaDb: 20 });
  });

  it('takes the RF gain slider away, which moves nothing on this receiver, and keeps it for the dongle', () => {
    open(true);
    const slider = (id: string): HTMLElement => q(`ham-sdr-${id}-gain`).closest('label')!;
    expect(slider('sdr').style.display).toBe('none');
    const pick = document.querySelector<HTMLSelectElement>('#ham-sdr-app-device')!;
    pick.value = 'dongle';
    pick.dispatchEvent(new Event('change'));
    refresh();
    expect(slider('dongle').style.display).toBe('');
  });

  it('saves the frequency correction and hands it to the receiver, within 100 ppm', () => {
    open();
    source = 'hackrf';
    const ppm = q<HTMLInputElement>('ham-sdr-sdr-ppm');
    ppm.value = '250';
    ppm.dispatchEvent(new Event('change'));
    refresh();
    expect(h.m.radio('sdr')?.ppm).toBe(100);
    expect(engine.setSimPpm).toHaveBeenLastCalledWith(100);
  });

  it('says so when the computer cannot keep up, and only then', () => {
    open();
    source = 'hackrf';
    refresh();
    expect(q('ham-engine-slow').hidden).toBe(true);
    slow = true;
    refresh();
    expect(q('ham-engine-slow').hidden).toBe(false);
    expect(q('ham-engine-slow').textContent).toBe(SLOW_TEXT);
  });
});
