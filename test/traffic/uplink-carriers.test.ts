/** Two stations at one satellite: only carriers that lie on each other fail the mission (#149) */

import { EventBus } from '@app/events/event-bus';
import { type DualTransmissionViolationData, Events } from '@app/events/events';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { TrafficControlManager } from '@app/traffic/traffic-control-manager';
import { findCarrierOverlap, type UplinkCarrier, uplinkCarriers } from '@app/traffic/uplink-carriers';
import { afterEach, describe, expect, it } from 'vitest';
import '../helpers/all-campaigns';
import { endMission, startMission } from '../helpers/real-mission';

const carrier = (frequencyHz: number, bandwidthHz: number, polarization: UplinkCarrier['polarization'] = 'H'): UplinkCarrier => ({ frequencyHz, bandwidthHz, polarization });

describe('findCarrierOverlap', () => {
  const base = [carrier(6_000e6, 10e6)];

  it.each([
    ['the same carrier', carrier(6_000e6, 10e6), { lowHz: 5_995e6, highHz: 6_005e6 }],
    ['a part of it', carrier(6_008e6, 10e6), { lowHz: 6_003e6, highHz: 6_005e6 }],
    ['an unknown polarization', carrier(6_000e6, 2e6, null), { lowHz: 5_999e6, highHz: 6_001e6 }],
    ['a circular one on a linear one', carrier(6_000e6, 2e6, 'RHCP'), { lowHz: 5_999e6, highHz: 6_001e6 }],
    ['a neighbor that only touches', carrier(6_010e6, 10e6), null],
    ['another frequency', carrier(6_050e6, 10e6), null],
    ['the opposite polarization', carrier(6_000e6, 10e6, 'V'), null],
  ])('%s', (_name, other, expected) => {
    expect(findCarrierOverlap(base, [other])).toEqual(expected);
  });

  it('looks at every carrier of both stations, and at circular pairs', () => {
    expect(findCarrierOverlap([carrier(5_900e6, 1e6), ...base], [carrier(6_100e6, 1e6), ...base])).not.toBeNull();
    expect(findCarrierOverlap([carrier(6e9, 1e6, 'LHCP')], [carrier(6e9, 1e6, 'RHCP')])).toBeNull();
    expect(findCarrierOverlap(base, [])).toBeNull();
  });
});

describe('both stations of mission 11 at TIDEMARK-1', () => {
  afterEach(() => {
    TrafficControlManager.destroy();
    endMission();
  });

  /** Both real transmit chains on the air. `change` works on the modems of the second station. */
  async function radiateTogether(change: (modem: { ifSignal: { frequency: number } }) => void) {
    const { stations, run } = await startMission('nats-scenario11');
    const violations: DualTransmissionViolationData[] = [];
    EventBus.getInstance().on(Events.DUAL_TRANSMISSION_VIOLATION, (data) => violations.push(data));
    const satellite = SimulationManager.getInstance().registry.get(61525);
    if (!satellite) throw new Error('no TIDEMARK-1');
    const [first, second] = stations;
    second.transmitters[0].state.modems = structuredClone(first.transmitters[0].state.modems);
    for (const modem of second.transmitters[0].state.modems) change(modem as never);
    const traffic = TrafficControlManager.getInstance();
    if (!traffic.getOwner(61525)) traffic.initializeOwnership(61525, first.state.id);
    for (const gs of stations) {
      const frontEnd = gs.rfFrontEnds[0];
      frontEnd.hpaModule.handleControlPlaceChange(false);
      frontEnd.hpaModule.handlePowerToggle(true, () => undefined);
      frontEnd.bucModule.handlePowerToggle(true);
      frontEnd.bucModule.state.isMuted = false;
      for (const modem of gs.transmitters[0].state.modems) Object.assign(modem, { isPowered: true, isTransmitting: true });
      if (!frontEnd.hpaModule.state.isHpaEnabled) frontEnd.hpaModule.handleHpaToggle();
    }
    for (let i = 0; i < 20; i++) {
      for (const gs of stations) Object.assign(gs.antennas[0].state, { azimuth: satellite.az, elevation: satellite.el });
      run(0.5);
    }

    return { carriers: stations.map((gs) => uplinkCarriers(gs)), violations };
  }

  it('fails when they carry the same traffic, and names the band', async () => {
    const { carriers, violations } = await radiateTogether(() => undefined);
    expect(carriers[0].length).toBeGreaterThan(0);
    expect(carriers[1].length).toBeGreaterThan(0);
    const [{ frequencyHz, bandwidthHz, polarization }] = carriers[0];
    expect(bandwidthHz).toBeGreaterThan(0);
    expect(polarization).toMatch(/^[HV]$|^[LR]HCP$/u);
    expect(violations).toHaveLength(1);
    expect(violations[0].overlap.lowHz).toBeLessThan(frequencyHz);
    expect(violations[0].overlap.highHz).toBeGreaterThan(frequencyHz);
  });

  it('is normal shared use when their frequencies are apart', async () => {
    const { carriers, violations } = await radiateTogether((modem) => {
      modem.ifSignal.frequency += 60e6;
    });
    expect(carriers[0].length).toBeGreaterThan(0);
    expect(carriers[1].length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });
});
