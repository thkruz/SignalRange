/** Handover to VT-01 in the restoration mission: the equipment decides, not only the objective order. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroundStationConfig } from '../../src/assets/ground-station/ground-station-state';
import { scenario12Data } from '../../src/campaigns/nats/scenario12';
import type { RFFrontEndCore, RFFrontEndState } from '../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../src/equipment/rf-front-end/rf-front-end-factory';
import type { TransmitterModem } from '../../src/equipment/transmitter/transmitter';
import { EventBus } from '../../src/events/event-bus';
import { FIXED_STEP_MS, SimClock } from '../../src/simulation/sim-clock';
import { TrafficControlManager } from '../../src/traffic/traffic-control-manager';

const stations: unknown[] = [];
vi.mock('../../src/simulation/simulation-manager', () => ({
  SimulationManager: { getInstance: () => ({ groundStations: stations, satellites: [], registry: { get: () => undefined } }) },
}));
vi.mock('../../src/scenario-manager', () => ({ ScenarioManager: { getInstance: () => ({ settings: { trafficOwnership: [] } }) } }));

let isLocked = true;
const receiver = {
  state: { activeModem: 1, modems: [{ modemNumber: 1 }] },
  getSignalsInBandwidth: () => ({ hasLock: isLocked }),
  getSnrForModem: () => 12,
};

const NORAD = 61525;
const vermont = (scenario12Data.settings.groundStations as GroundStationConfig[]).find(({ id }) => id === 'VT-01') as GroundStationConfig;

/** The VT-01 transmit chain as S12 authors it; the receive side is locked with margin */
function build(config: object = {}): { frontEnd: RFFrontEndCore; modems: TransmitterModem[] } {
  document.body.innerHTML = '<div id="fe"></div>';
  const frontEnd = createRFFrontEnd('fe', { ...(vermont.rfFrontEnds[0] as RFFrontEndState), ...config }, 'standard');
  const modems = structuredClone(vermont.transmitters[0].modems) as TransmitterModem[];
  frontEnd.connectTransmitter({ state: { modems }, isModemInIntermittentDropout: () => false } as never);
  stations.length = 0;
  stations.push({ state: { id: 'VT-01' }, rfFrontEnds: [frontEnd], antennas: [], receivers: [receiver], transmitters: [{ state: { modems } }] });

  return { frontEnd, modems };
}

function run(frontEnd: RFFrontEndCore, seconds: number): void {
  for (let i = 0; i < Math.round((seconds * 1000) / FIXED_STEP_MS); i++) {
    SimClock.step();
    frontEnd.update();
  }
}

/** The mission's preparation: converter on, gain corrected, amplifier on, modem on */
function prepare(frontEnd: RFFrontEndCore, modems: TransmitterModem[]): void {
  // S12 starts with the amplifier in Local at the rack
  frontEnd.hpaModule.handleControlPlaceChange(false);
  frontEnd.device.buc.state.isPowered = true;
  run(frontEnd, 0.1);
  frontEnd.hpaModule.handlePowerToggle(true, () => undefined);
  for (const modem of modems) {
    modem.isPowered = true;
    modem.isTransmitting = true;
  }
  run(frontEnd, 1);
}

const readiness = () => TrafficControlManager.getInstance().checkStationReadiness('VT-01', NORAD);

describe('handover while the amplifier warms up', () => {
  beforeEach(() => {
    EventBus.destroy();
    TrafficControlManager.destroy();
    SimClock.reset();
    isLocked = true;
  });

  afterEach(() => {
    TrafficControlManager.destroy();
    EventBus.destroy();
    document.body.innerHTML = '';
  });

  it('names everything that is still off at the start', () => {
    const { frontEnd } = build();
    run(frontEnd, 0.1);
    const { isReady, notReadyReason } = readiness();
    expect(isReady).toBe(false);
    expect(notReadyReason).toContain('HPA power is off');
    expect(notReadyReason).toContain('BUC power is off');
    expect(notReadyReason).toContain('TX modem is not transmitting');
  });

  it('is refused while warming even when it is executed directly, and drops the transmit reasons once warm', () => {
    const { frontEnd, modems } = build();
    run(frontEnd, 0.1);
    prepare(frontEnd, modems);
    expect(readiness().notReadyReason).toMatch(/HPA is warming up, 4:\d\d left/u);

    const manager = TrafficControlManager.getInstance();
    manager.initializeOwnership(NORAD, 'ME-02');
    manager.initiateHandover(NORAD, 'VT-01');
    Object.assign(manager.getOwnershipState(NORAD) as object, { sourceStationReady: true, targetStationReady: true });
    expect(manager.executeHandover(NORAD)).toBe(false);
    expect(manager.getOwner(NORAD)).toBe('ME-02');
    expect(frontEnd.hpaModule.state.isHpaEnabled).toBe(false);

    SimClock.advanceRun(300_000);
    run(frontEnd, 0.1);
    // Staged as the mission grades it: warm, output still off
    expect(frontEnd.hpaModule.operatingState).toBe('standby');
    expect(readiness()).toMatchObject({ isReady: true, notReadyReason: null });
    isLocked = false;
    expect(readiness().notReadyReason).toBe('VT-01: no receive carrier lock');
    isLocked = true;
    Object.assign(manager.getOwnershipState(NORAD) as object, { sourceStationReady: true, targetStationReady: true });
    expect(manager.executeHandover(NORAD)).toBe(true);
    expect(manager.getOwner(NORAD)).toBe('VT-01');
    expect(frontEnd.hpaModule.operatingState).toBe('transmit');
  });

  it('takes back a remembered enable at the station that gives the traffic away', () => {
    const { frontEnd, modems } = build();
    run(frontEnd, 0.1);
    prepare(frontEnd, modems);
    frontEnd.hpaModule.handleHpaToggle();
    expect(frontEnd.hpaModule.isEnableRequested).toBe(true);

    const manager = TrafficControlManager.getInstance();
    manager.initializeOwnership(NORAD, 'VT-01');
    manager.initiateHandover(NORAD, 'ME-02');
    Object.assign(manager.getOwnershipState(NORAD) as object, { sourceStationReady: true, targetStationReady: true });
    stations.push({ state: { id: 'ME-02' }, rfFrontEnds: [], antennas: [], receivers: [receiver], transmitters: [] });
    expect(manager.executeHandover(NORAD)).toBe(true);
    expect(frontEnd.hpaModule.isEnableRequested).toBe(false);

    SimClock.advanceRun(300_000);
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.operatingState).toBe('standby');
  });

  it.each([false, true])('leaves the output off after giving the traffic away without amplifier power (Local: %s)', (isLocal) => {
    const { frontEnd, modems } = build();
    run(frontEnd, 0.1);
    prepare(frontEnd, modems);
    SimClock.advanceRun(300_000);
    run(frontEnd, 0.1);
    frontEnd.hpaModule.handleHpaToggle();
    expect(frontEnd.hpaModule.operatingState).toBe('transmit');
    frontEnd.hpaModule.handlePowerToggle(false, () => undefined);
    if (isLocal) frontEnd.hpaModule.handleControlPlaceChange(true);

    const manager = TrafficControlManager.getInstance();
    manager.initializeOwnership(NORAD, 'VT-01');
    manager.initiateHandover(NORAD, 'ME-02');
    Object.assign(manager.getOwnershipState(NORAD) as object, { sourceStationReady: true, targetStationReady: true });
    stations.push({ state: { id: 'ME-02' }, rfFrontEnds: [], antennas: [], receivers: [receiver], transmitters: [] });
    expect(manager.executeHandover(NORAD)).toBe(true);

    if (isLocal) frontEnd.hpaModule.handleControlPlaceChange(false);
    frontEnd.hpaModule.handlePowerToggle(true, () => undefined);
    run(frontEnd, 1);
    SimClock.advanceRun(300_000);
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.operatingState).toBe('standby');
  });

  it('gives no reason at a station without a warm-up', () => {
    const { frontEnd } = build({ hpaWarmupS: undefined });
    run(frontEnd, 0.1);
    expect(readiness().notReadyReason).toBeNull();
  });
});
