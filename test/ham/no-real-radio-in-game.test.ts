/** @file no-real-radio-in-game - SignalRange is a simulation only: no state builds a real-radio control, and navigator.usb is never called */
import { S01_SCENE } from '@app/campaigns/ham-sdr/tech/s01-station';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { ScenarioManager } from '@app/scenario-manager';
import { browserDeps, type SdrEngine, sdrEngine } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';

const REAL_CONTROLS = ['ham-real-radio', 'ham-real-connect', 'ham-real-recording', 'ham-real-bias-tee', 'ham-engine-start', 'ham-engine-antpower-locked'];
const built = (): string[] => REAL_CONTROLS.filter((id) => document.querySelector(`[data-testid="${id}"]`));
const usb = { getDevices: vi.fn(async () => []), requestDevice: vi.fn(async () => Promise.reject(new Error('none'))), addEventListener: vi.fn(), removeEventListener: vi.fn() };

function open(sim: unknown): HamSdrConsoleTab {
  ScenarioManager.getInstance().settings.hamSimulatedRadio = sim as never;
  document.body.innerHTML = '<div id="canvas-content"></div>';

  return new HamSdrConsoleTab(harness(baseConfig()).m, 'canvas-content');
}

describe('no real radio in the game', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'usb', { configurable: true, value: usb });
    const engine: SdrEngine = sdrEngine();
    vi.spyOn(engine, 'startSimulated').mockResolvedValue(undefined as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'usb');
    ScenarioManager.getInstance().settings.hamSimulatedRadio = undefined;
    document.body.innerHTML = '';
  });

  it.each([
    ['a mission without a radio scene', undefined],
    ['a mission with a radio scene', { seed: 1, scene: S01_SCENE }],
    ['the sandbox', { seed: 1, antennaModel: true }],
  ])('%s builds no real-radio control and asks for no device', (_name, sim) => {
    const tab = open(sim);
    expect(built()).toEqual([]);
    tab.dispose();
    expect(usb.requestDevice).not.toHaveBeenCalled();
    expect(usb.getDevices).not.toHaveBeenCalled();
  });

  it('gives the engine no way to a USB radio', async () => {
    const deps = browserDeps();
    expect([deps.requestHackrf, deps.requestRadio, deps.usb]).toEqual([undefined, undefined, undefined]);
    await sdrEngine().startRadio();
    expect(sdrEngine().diagnostics().state).not.toBe('running');
    expect(usb.requestDevice).not.toHaveBeenCalled();
    expect(usb.getDevices).not.toHaveBeenCalled();
  });
});
