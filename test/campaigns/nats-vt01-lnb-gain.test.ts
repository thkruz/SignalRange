/**
 * The Vermont LNB at the two gains the C1 missions use, 60 and 65 dB (phase 59). Real satellite carriers through the
 * real antenna: the gain moves the IF level, and leaves the receive quality alone.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let simNowMs = Date.UTC(2026, 1, 20, 14, 34, 0);

vi.mock('@app/simulation/sim-time', () => ({
  getSimulatedNowMs: () => simNowMs,
  getSimulatedNow: () => new Date(simNowMs),
}));

let simSatellites: import('@app/equipment/satellite/satellite').Satellite[] = [];

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: () => ({
      satellites: simSatellites,
      getSatByNoradId: (noradId: number) => simSatellites.find((sat) => sat.noradId === noradId) ?? null,
      isDeveloperMode: false,
      groundStations: [],
      update: () => undefined,
      draw: () => undefined,
      sync: () => undefined,
    }),
    destroy: () => undefined,
  },
}));

import type { GroundStationConfig } from '@app/assets/ground-station/ground-station-state';
import { scenario10Data } from '@app/campaigns/nats/scenario10';
import { scenario13Data } from '@app/campaigns/nats/scenario13';
import type { AntennaCore } from '@app/equipment/antenna/antenna-core';
import { createAntenna } from '@app/equipment/antenna/antenna-factory';
import { Receiver } from '@app/equipment/receiver/receiver';
import type { RFFrontEndState } from '@app/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '@app/equipment/rf-front-end/rf-front-end-factory';
import type { Satellite } from '@app/equipment/satellite/satellite';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import type { ScenarioData } from '@app/ScenarioData';
import { Rng } from '@app/simulation/rng';
import { FIXED_STEP_MS, SimClock } from '@app/simulation/sim-clock';
import type { dB, Hertz } from '@app/types';

const sumDbm = (levels: number[]) => 10 * Math.log10(levels.reduce((sum, dbm) => sum + 10 ** (dbm / 10), 0));

/** Vermont on its own satellite for 60 s, as the mission sets it up, at the given LNB gain */
function receive(scenario: ScenarioData, gain: number) {
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(1234);
  document.body.innerHTML = '<div id="lg-fe"></div><div id="lg-rx"></div>';
  const gs = (scenario.settings.groundStations as GroundStationConfig[]).find(({ id }) => id === 'VT-01');
  if (!gs) throw new Error('no VT-01');
  simSatellites = scenario.settings.satellites as Satellite[];
  for (const s of simSatellites) s.rxSignal = [];
  const modems = gs.transmitters[0].modems ?? [];
  const noradId = modems[0].ifSignal.noradId;

  const state = { ...(gs.antennasState?.[0] ?? {}), isPowered: true, isOperational: true };
  const antenna = createAntenna('lg-ant', 'headless', gs.antennas[0], state, 1) as AntennaCore;
  antenna.attachStationLocation(gs.location.latitude, gs.location.longitude, gs.location.elevation);
  const authored = gs.rfFrontEnds[0] as RFFrontEndState;
  const frontEnd = createRFFrontEnd('lg-fe', { ...authored, lnb: { ...authored.lnb, gain: gain as dB } }, 'standard');
  frontEnd.groundStationId = gs.id;
  frontEnd.connectAntenna(antenna);
  antenna.attachRfFrontEnd(frontEnd);
  const receiver = new Receiver('lg-rx', [antenna], gs.receivers?.[0], 1);
  receiver.connectRfFrontEnd(frontEnd);
  frontEnd.connectTransmitter({ state: { modems }, isModemInIntermittentDropout: () => false } as never);
  antenna.handleTrackingModeChange('program-track');
  antenna.handleTargetSatelliteChange(noradId);

  for (let i = 0; i < Math.round(60_000 / FIXED_STEP_MS); i++) {
    simNowMs += FIXED_STEP_MS;
    SimClock.step();
    for (const s of simSatellites) s.update();
    EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS);
  }

  const lnb = frontEnd.lnbModule;
  const info = receiver.getSignalsInBandwidth(receiver.state.modems[0]);
  return {
    authoredGain: authored.lnb.gain,
    inputDbm: sumDbm(lnb.rxSignalsIn.map((c) => c.power)),
    outputDbm: sumDbm(lnb.postLNASignals.map((c) => c.power)),
    noiseDbm: lnb.getNoiseFloor(36e6 as Hertz),
    noiseTemperature: lnb.state.noiseTemperature,
    compressionDb: lnb.compressionDb,
    alarms: lnb.getAlarms(),
    hasLock: info.hasLock,
    esN0: info.effectiveEsN0_dB ?? Number.NaN,
  };
}

describe('Vermont LNB at 60 and 65 dB', { timeout: 60_000 }, () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  });

  afterEach(() => {
    EventBus.destroy();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it.each([
    ['S13', scenario13Data, 60],
    ['S10', scenario10Data, 65],
  ])('%s: 5 dB more gain is 5 dB more IF level, with the same noise temperature, lock and Es/N0', (_name, scenario, authoredGain) => {
    const at60 = receive(scenario, 60);
    const at65 = receive(scenario, 65);

    expect(at60.authoredGain).toBe(authoredGain);
    for (const [run, gain] of [
      [at60, 60],
      [at65, 65],
    ] as const) {
      expect(run.outputDbm - run.inputDbm).toBeCloseTo(gain, 3);
      expect(run.compressionDb).toBe(0);
      expect(run.alarms).toEqual([]);
      expect(run.hasLock).toBe(true);
    }
    expect(at65.inputDbm).toBeCloseTo(at60.inputDbm, 1);
    expect(at65.noiseTemperature).toBeCloseTo(at60.noiseTemperature, 3);
    expect(at65.esN0).toBeCloseTo(at60.esN0, 1);
  });
});
