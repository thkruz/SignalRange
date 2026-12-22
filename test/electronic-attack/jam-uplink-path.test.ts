/**
 * The jam on the real SANDSTORM antenna, RF front end and COBALT-4: it reaches
 * the satellite once, through the antenna's uplink, and J/S comes from what the
 * satellite receives. Run with each scenario's own settings and jam strings.
 */
import type { GroundStationConfig } from '@app/assets/ground-station/ground-station-state';
import { ccsScenario1Data } from '@app/campaigns/ccs/scenario1';
import { ccsScenario2Data } from '@app/campaigns/ccs/scenario2';
import { type ElectronicAttackConfig, ElectronicAttackManager } from '@app/electronic-attack/electronic-attack-manager';
import type { AntennaCore } from '@app/equipment/antenna/antenna-core';
import { createAntenna } from '@app/equipment/antenna/antenna-factory';
import { createRFFrontEnd } from '@app/equipment/rf-front-end/rf-front-end-factory';
import type { Satellite } from '@app/equipment/satellite/satellite';
import { EventBus } from '@app/events/event-bus';
import { afterEach, describe, expect, it, vi } from 'vitest';

const sim = vi.hoisted(() => ({ satellites: [] as unknown[], groundStations: [] as unknown[], settings: {} as Record<string, unknown> }));

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: () => ({
      satellites: sim.satellites,
      groundStations: sim.groundStations,
      registry: { get: (norad: number) => (sim.satellites as Satellite[]).find((s) => s.noradId === norad) },
      getSatByNoradId: (norad: number) => (sim.satellites as Satellite[]).find((s) => s.noradId === norad) ?? null,
      isDeveloperMode: false,
    }),
    destroy: () => undefined,
  },
}));

vi.mock('@app/scenario-manager', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/scenario-manager')>()),
  ScenarioManager: { getInstance: () => ({ settings: sim.settings }) },
}));

/** Free-space loss, dB */
const freeSpaceLossDb = (frequencyHz: number, distanceKm: number): number => 20 * Math.log10((4 * Math.PI * distanceKm * 1000 * frequencyHz) / 299_792_458);

function bootStation(scenario: typeof ccsScenario1Data, modemNumber: number) {
  const settings = scenario.settings as unknown as { groundStations: GroundStationConfig[]; satellites: Satellite[]; electronicAttack: ElectronicAttackConfig };
  const station = settings.groundStations[0];
  const config = settings.electronicAttack;
  const target = settings.satellites.find((s) => s.noradId === config.targetNoradId)!;
  target.rxSignal = [];
  target.update();

  document.body.innerHTML = '<div id="jam-fe"></div>';
  const index = config.jamAntennaIndex ?? 0;
  const key = index === 0 ? (station.antennaConfigKey ?? station.antennas[0]) : station.antennas[index];
  const antenna = createAntenna('jam-ant', 'headless', key, { isPowered: true, isOperational: true }, station.teamId ?? 1) as AntennaCore;
  antenna.attachStationLocation(station.location.latitude, station.location.longitude, station.location.elevation);
  antenna.state.azimuth = target.az;
  antenna.state.elevation = target.el;
  const frontEnd = createRFFrontEnd('jam-fe', station.rfFrontEnds[index], 'standard');
  frontEnd.connectAntenna(antenna);
  antenna.attachRfFrontEnd(frontEnd);

  const modems = station.transmitters![0].modems.map((m) => ({ ...m, isTransmitting: m.modem_number === modemNumber, isFaulted: false, isLoopback: false }));
  frontEnd.connectTransmitter({ state: { modems }, isModemInIntermittentDropout: () => false } as never);
  const hpa = frontEnd.hpaModule;
  hpa.state.isPowered = true;
  hpa.state.isHpaEnabled = true;

  sim.satellites = [target];
  sim.groundStations = [{ state: { id: config.groundStationId }, antennas: [antenna], rfFrontEnds: [frontEnd] }];
  sim.settings = scenario.settings as unknown as Record<string, unknown>;

  const manager = ElectronicAttackManager.getInstance();
  const run = () => {
    for (let i = 0; i < 5; i++) {
      frontEnd.update();
      (antenna as unknown as { updateTxSignals_: () => void }).updateTxSignals_();
      target.update();
      (manager as unknown as { update_: () => void }).update_();
    }

    return manager.getAssessment()!;
  };

  return { config, target, antenna, hpa, run };
}

afterEach(() => {
  ElectronicAttackManager.destroy();
  EventBus.destroy();
});

describe.each([
  ['ccs 1, primary string', ccsScenario1Data, 1],
  ['ccs 2, primary string', ccsScenario2Data, 1],
  ['ccs 2, backup string', ccsScenario2Data, 2],
])('jam uplink path: %s', (_name, scenario, modemNumber) => {
  it('puts one jam carrier on the target, takes J/S from it, and clears it when the jam stops', () => {
    const { config, target, antenna, hpa, run } = bootStation(scenario, modemNumber);
    const assessment = run();

    const arrivals = antenna.uplinkArrivalsAt(target.noradId);
    expect(arrivals).toHaveLength(1);
    expect(target.rxSignal).toEqual(arrivals);
    expect(target.externalSignal.map((s) => s.signalId)).toEqual(['COBALT-4-SVC-Uplink']);

    // J/S as the satellite gets it: the jam arrival against the victim's EIRP over the victim's path
    const victim = target.externalSignal[0];
    const victimAtSatellite = (victim.power as number) - freeSpaceLossDb(victim.frequency as number, target.uplinkReferenceRangeKm());
    const jamAtSatellite = target.uplinkEquivalentEirpDbm(arrivals[0], 'H')! - freeSpaceLossDb(arrivals[0].frequency as number, target.uplinkReferenceRangeKm());
    expect(assessment.jToSDb).toBeCloseTo(jamAtSatellite - victimAtSatellite, 6);
    expect(jamAtSatellite).toBeCloseTo(arrivals[0].power as number, 1);
    // On boresight, J is the antenna's radiated EIRP less the path difference to the victim uplink (under 1 dB)
    expect(Math.abs(assessment.jamPowerDbm! - (antenna.txSignalsOut[0].power as number))).toBeLessThan(1);
    expect(assessment.jToSDb).toBeGreaterThanOrEqual(config.effectiveJtoSDb ?? 6);
    expect(assessment.isEffective).toBe(true);

    hpa.state.isHpaEnabled = false;
    const off = run();
    expect(target.rxSignal).toHaveLength(0);
    expect(off.jToSDb).toBeNull();
    expect(off.isEffective).toBe(false);
  });
});
