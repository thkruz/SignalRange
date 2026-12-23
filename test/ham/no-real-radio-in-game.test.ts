/** @file no-real-radio-in-game - with WebUSB present the game still builds no real-radio control and asks for no USB device */
import { S01_SCENE } from '@app/campaigns/ham-sdr/tech/s01-station';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { ScenarioManager } from '@app/scenario-manager';
import { type SdrEngine, sdrEngine } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';

const REAL_CONTROLS = ['ham-real-radio', 'ham-real-connect', 'ham-engine-start', 'ham-engine-gains'];
const built = (): string[] => REAL_CONTROLS.filter((id) => document.querySelector(`[data-testid="${id}"]`));
const usb = { getDevices: vi.fn(async () => []), requestDevice: vi.fn(async () => Promise.reject(new Error('none'))), addEventListener: vi.fn(), removeEventListener: vi.fn() };
const flags = window as { SR_TEST_REAL_RADIO?: boolean };

function open(sim: unknown): HamSdrConsoleTab {
  ScenarioManager.getInstance().settings.hamSimulatedRadio = sim as never;
  document.body.innerHTML = '<div id="canvas-content"></div>';

  return new HamSdrConsoleTab(harness(baseConfig()).m, 'canvas-content');
}

describe('real radio controls', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'usb', { configurable: true, value: usb });
    const engine: SdrEngine = sdrEngine();
    vi.spyOn(engine, 'startSimulated').mockResolvedValue(undefined as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete flags.SR_TEST_REAL_RADIO;
    Reflect.deleteProperty(navigator, 'usb');
    ScenarioManager.getInstance().settings.hamSimulatedRadio = undefined;
    document.body.innerHTML = '';
  });

  it.each([
    ['a mission without a radio scene', undefined],
    ['a mission with a radio scene', { seed: 1, scene: S01_SCENE }],
    ['the sandbox', { seed: 1, antennaModel: true }],
  ])('%s builds none', (_name, sim) => {
    const tab = open(sim);
    expect(built()).toEqual([]);
    tab.dispose();
    expect(usb.requestDevice).not.toHaveBeenCalled();
    expect(usb.getDevices).not.toHaveBeenCalled();
  });

  it('are built for a host that asks for them', () => {
    flags.SR_TEST_REAL_RADIO = true;
    const tab = open(undefined);
    expect(built()).toEqual(REAL_CONTROLS);
    tab.dispose();
  });
});
