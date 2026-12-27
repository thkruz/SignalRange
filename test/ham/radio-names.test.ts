/** @file radio-names - every radio in use has a made-up name, and no state of the bench window or campaign text shows a real one */
import '../helpers/all-campaigns';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { S01_SCENE } from '@app/campaigns/ham-sdr/tech/s01-station';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { HAM_PROFILES } from '@app/ham/ham-profiles';
import { RADIO_NAMES } from '@app/ham/radio-names';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { SCENARIOS, ScenarioManager } from '@app/scenario-manager';
import { type SdrEngine, sdrEngine } from '@app/sdr/engine/engine-client';
import { SIM_HACKRF_LABEL } from '@app/sdr/engine/sim/simulated-hackrf';
import { SIM_RADIO_LABEL } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseConfig, harness } from './manager/harness';
import { REAL_PRODUCT_NAMES } from './product-name-blocklist';

const filesUnder = (dir: string, ext: RegExp): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name), ext) : ext.test(e.name) ? [join(dir, e.name)] : []));

/** Every string reachable from a value: what a scenario can put on screen */
function strings(value: unknown, seen = new Set<unknown>()): string[] {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  const entries = value instanceof Map || value instanceof Set ? [...value.values()] : Object.values(value);

  return entries.flatMap((v) => strings(v, seen));
}

const offenders = (texts: readonly string[]): string[] => texts.filter((t) => REAL_PRODUCT_NAMES.test(t)).map((t) => t.slice(0, 120));

describe('radio names', () => {
  it('has an entry for every KLGS receiver profile the game uses', () => {
    const modules = new Set(
      filesUnder('src', /\.ts$/u)
        .filter((f) => !f.includes('node_modules'))
        .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/@klgs\/equipment\/receivers\/([\w-]+)/gu)].map((m) => m[1]))
    );
    expect(modules.size).toBeGreaterThan(0);
    for (const module of modules) {
      const { id } = JSON.parse(readFileSync(`lib/klgs/packages/equipment/src/receivers/${module}.json`, 'utf8')) as { id: string };
      expect(Object.keys(RADIO_NAMES), module).toContain(id);
    }
  });

  it('gives profiles and simulated receivers clean names', () => {
    expect(offenders([...Object.values(RADIO_NAMES).flatMap((n) => [n.name, n.short]), SIM_RADIO_LABEL, SIM_HACKRF_LABEL])).toEqual([]);
    expect(offenders(Object.values(HAM_PROFILES).map((p) => p.label))).toEqual([]);
  });

  it('keeps real names out of all campaign text', () => {
    expect(SCENARIOS.length).toBeGreaterThan(10);
    expect(offenders(strings(SCENARIOS))).toEqual([]);
    const data = filesUnder('src/campaigns', /\.json$/u);
    expect(data.length).toBeGreaterThan(0);
    expect(offenders(data.flatMap((f) => strings(JSON.parse(readFileSync(f, 'utf8')))))).toEqual([]);
  });
});

describe('radio names in the bench window', () => {
  let state: string;
  let running: boolean;

  /** Text and accessible names of everything built */
  const shown = (): string[] => [
    document.body.textContent ?? '',
    ...[...document.body.querySelectorAll('*')].flatMap((el) => ['aria-label', 'aria-valuetext', 'title', 'placeholder', 'alt'].map((a) => el.getAttribute(a) ?? '')),
  ];

  beforeEach(() => {
    state = 'idle';
    running = false;
    const engine: SdrEngine = sdrEngine();
    vi.spyOn(engine, 'startSimulated').mockResolvedValue(undefined as never);
    vi.spyOn(engine, 'active', 'get').mockImplementation(() => running);
    vi.spyOn(engine, 'state', 'get').mockImplementation(() => state as never);
    vi.spyOn(engine, 'diagnostics').mockImplementation(
      () =>
        ({
          state,
          message: state === 'error' || state === 'lost' ? 'stopped' : '',
          info: running ? { label: SIM_RADIO_LABEL, sampleRateHz: 2e6, centerFrequencyHz: 98e6 } : null,
          continuity: null,
          dsp: null,
          fullScaleFraction: null,
          gains: { lnaDb: 16, vgaDb: 16, ampOn: false },
          scene: { hardwareEnabled: true, transmitters: [] },
          framesPerSecond: 0,
          longTasks: 0,
          longestTaskMs: 0,
          audio: null,
          audioOn: false,
          latency: null,
          vfo: null,
        }) as never
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ScenarioManager.getInstance().settings.hamSimulatedRadio = undefined;
    document.body.innerHTML = '';
  });

  it.each([
    ['a mission without a radio scene', undefined],
    ['a mission with a radio scene', { seed: 1, scene: S01_SCENE }],
    ['the sandbox', { seed: 1, antennaModel: true }],
  ])('%s shows none, in any receiver state', (_name, sim) => {
    for (const profileId of ['usb-sdr', 'wideband-sdr']) {
      ScenarioManager.getInstance().settings.hamSimulatedRadio = sim as never;
      document.body.innerHTML = '<div id="canvas-content"></div>';
      const config = baseConfig();
      for (const d of config.devices) if (d.kind === 'sdr') d.profileId = profileId;
      const tab = new HamSdrConsoleTab(harness(config).m, 'canvas-content');
      for (const s of ['idle', 'starting', 'running', 'stopping', 'lost', 'error']) {
        state = s;
        running = s === 'running';
        EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);
        expect(offenders(shown()), `${profileId} ${s}`).toEqual([]);
      }
      tab.dispose();
    }
  });
});
