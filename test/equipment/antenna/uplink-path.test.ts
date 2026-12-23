/**
 * The uplink's path to each satellite: rain belongs to it, once, at that satellite's elevation, and a satellite with
 * no range has no path.
 */

import { ANTENNA_CONFIG_KEYS } from '@app/equipment/antenna/antenna-config-keys';
import { AntennaCore, type AntennaState } from '@app/equipment/antenna/antenna-core';
import type { RfSignal } from '@app/types';
import { describe, expect, it, vi } from 'vitest';

const mockSats: any[] = [];

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: () => ({ satellites: mockSats, getSatsByAzEl: () => [], getSatByNoradId: () => null, isDeveloperMode: false }),
  },
}));

class TxAntenna extends AntennaCore {
  protected override addListeners_(): void {
    /* headless */
  }
  syncDomWithState(): void {
    /* headless */
  }
  draw(): void {
    /* headless */
  }
  runTxUpdate(): void {
    (this as any).updateTxSignals_();
  }
}

const omtCarrier = { signalId: 'tx-1', frequency: 14.2e9, power: 40, bandwidth: 36e6, polarization: 'H' } as unknown as RfSignal;

function setUp(state: Partial<AntennaState>, satEl: number, rangeKm = 38_000) {
  const sat = { noradId: 1, az: 180, el: satEl, rangeKm, rotation: 0, rxSignal: [] as RfSignal[] };
  mockSats.splice(0, mockSats.length, sat);
  const antenna = new TxAntenna(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, { isPowered: true, azimuth: 180 as never, elevation: 30 as never, polarization: 0 as never, ...state }, 1, 1);
  (antenna as any).rfFrontEnd_ = { omtModule: { txSignalsOut: [omtCarrier] } };

  return { antenna, sat };
}

/** Power at the satellite and at the antenna, at a rain rate */
function powers(rainRate_mmh: number, satEl: number) {
  const { antenna, sat } = setUp({ rainRate_mmh }, satEl);
  antenna.runTxUpdate();

  return { antenna, atSatellite: sat.rxSignal[0].power as number, atAntenna: antenna.txSignalsOut[0].power as number };
}

describe('uplink path', () => {
  it('charges rain once: on the path to the satellite, not in the radiated power', () => {
    const dry = powers(0, 30);
    const wet = powers(25, 30);
    const rainDb = wet.antenna.rainAttenuation_dB(14.2e9, 30, 0);

    expect(rainDb).toBeGreaterThan(1);
    expect(wet.atAntenna).toBeCloseTo(dry.atAntenna, 9);
    expect(dry.atSatellite - wet.atSatellite).toBeCloseTo(rainDb, 9);
  });

  it("charges an off-boresight satellite the rain at its own elevation, not the dish's", () => {
    const dry = powers(0, 40);
    const wet = powers(25, 40);

    expect(dry.atSatellite - wet.atSatellite).toBeCloseTo(wet.antenna.rainAttenuation_dB(14.2e9, 40, 0), 9);
    expect(wet.antenna.rainAttenuation_dB(14.2e9, 30, 0) - wet.antenna.rainAttenuation_dB(14.2e9, 40, 0)).toBeGreaterThan(0.5);
  });

  it('puts nothing on a satellite with no range, and withdraws what it had put there', () => {
    const { antenna, sat } = setUp({}, 30);
    antenna.runTxUpdate();
    expect(sat.rxSignal).toHaveLength(1);

    sat.rangeKm = 0;
    antenna.runTxUpdate();
    expect(sat.rxSignal).toHaveLength(0);
    expect(antenna.uplinkArrivalsAt(1)).toHaveLength(0);
  });
});
