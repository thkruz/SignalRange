/**
 * @file sdr-app-readings - "Record reading" and the status line where a mission's signal is only in the radio scene: both
 * describe what the receiver is tuned to, not another transmission in the band. The engine is stubbed.
 */

import { hamSdrO06Data, O06_BEACON_HZ } from '@app/campaigns/ham-sdr/tech/o06-length-direction-place';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import type { EngineReading } from '@app/ham/engine-reading';
import type { HamStationConfig } from '@app/ham/ham-station-config';
import { HamSdrConsoleTab } from '@app/pages/mission-control/tabs/ham-sdr-console-tab';
import { ScenarioManager } from '@app/scenario-manager';
import { sdrEngine } from '@app/sdr/engine/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Harness, harness } from './manager/harness';

vi.mock('@app/sdr/engine/sim/sim-programme-loader', () => ({ loadSceneProgramme: (scene: unknown) => Promise.resolve({ scene, clip: null }) }));

const q = <T extends HTMLElement = HTMLElement>(testId: string): T => document.querySelector<T>(`[data-testid="${testId}"]`)!;
const refresh = (): void => EventBus.getInstance().emit(Events.HAM_STATION_UPDATED);

let h: Harness;
let reading: EngineReading | null;
const at = (levelDbfs: number | null): EngineReading => ({
  tunedHz: O06_BEACON_HZ,
  gainDb: 20,
  levelDbfs,
  noiseDbfs: levelDbfs === null ? null : -75,
  snrDb: levelDbfs === null ? null : levelDbfs + 75,
  fullScaleFraction: 0,
  overloaded: false,
  demodulated: true,
  squelchOpen: true,
});

describe('A reading of a signal that is only in the radio scene', () => {
  beforeEach(() => {
    ScenarioManager.getInstance().settings.hamSimulatedRadio = hamSdrO06Data.settings.hamSimulatedRadio;
    const engine = sdrEngine();
    vi.spyOn(engine, 'startSimulated').mockResolvedValue(undefined as never);
    vi.spyOn(engine, 'active', 'get').mockReturnValue(true);
    document.body.innerHTML = '<div id="canvas-content"></div>';
    h = harness(structuredClone(hamSdrO06Data.settings.hamStation) as HamStationConfig);
    const tab = new HamSdrConsoleTab(h.m, 'canvas-content');
    tab.show?.('laptop');
    h.m.setReceiveEngine(() => reading);
    reading = at(-64);
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: O06_BEACON_HZ / 1e6, mode: 'CW', filterHz: 500 } });
    h.advance(2);
    refresh();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    ScenarioManager.getInstance().settings.hamSimulatedRadio = undefined;
  });

  it('describes the beacon while a turn of the club net is on the air 2.65 MHz away', () => {
    expect(h.m.liveReception('sdr').length).toBeGreaterThan(0);
    expect(q('ham-sdr-sdr-audio').textContent).toContain('a carrier is in the passband');
  });

  it('lists each recorded reading with the antenna as it stood', () => {
    expect(q('ham-sdr-sdr-readings').hidden).toBe(true);
    q('ham-sdr-sdr-record').click();
    h.actOk({ type: 'antenna.adjust', deviceId: 'sdr-dipole', elementLengthsM: [0.496, 0.496], orientation: 'horizontal' });
    h.actOk({ type: 'antenna.place', deviceId: 'sdr-dipole', place: 'sill' });
    reading = at(-37);
    q('ham-sdr-sdr-record').click();
    refresh();
    const rows = [...q('ham-sdr-sdr-readings').children].map((li) => [...li.children].map((x) => x.textContent));
    expect(rows).toEqual([
      ['11 dB above noise', '144.290 MHz CW · 30 cm arms, upright, on the bench'],
      ['38 dB above noise', '144.290 MHz CW · 49.6 cm arms, level, on the sill'],
    ]);
  });

  it('records nothing while the receiver is still measuring', () => {
    reading = at(null);
    q('ham-sdr-sdr-record').click();
    refresh();
    expect(h.m.measurements({ instrument: 'receiver' })).toHaveLength(0);
    expect(q('ham-sdr-sdr-readings').hidden).toBe(true);
  });
});
