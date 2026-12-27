import '../../helpers/all-campaigns';
import type { GroundStation } from '@app/assets/ground-station/ground-station';
import { liveStates } from '@app/cctv/indoor/live-states';
import { SPOTS } from '@app/cctv/indoor/spots';
import { SCENARIOS } from '@app/scenario-manager';
import { READABLE_PARTS, unitReadout } from '@app/site3d/station/unit-readout';
import { describe, expect, it } from 'vitest';

const state = (s: object): { state: object } => ({ state: s });
const station = {
  antennas: [state({ azimuth: 0, elevation: 0, polarization: 0, isPowered: true, trackingMode: 'manual', beaconCN: null, targetSatelliteId: null })],
  rfFrontEnds: [
    {
      ...state({ hpa: { isPowered: true, isHpaEnabled: false, temperature: 45 }, buc: { isPowered: true }, gpsdo: { isPowered: true }, agc: {} }),
      hpaModule: { state: {}, isLocal: false, isTripped: false },
    },
  ],
  transmitters: [state({ modems: [{ modem_number: 1, isPowered: true, ifSignal: { frequency: 1405e6 } }] })],
  receivers: [],
} as unknown as GroundStation;

describe('the units a mission can send the player to read', () => {
  const asked = SCENARIOS.flatMap(({ id, objectives = [] }) =>
    objectives.flatMap(({ conditions }) => conditions.filter(({ type }) => type === 'unit-read').map(({ params }) => ({ id, part: params?.part ?? '' })))
  );

  it('are all fed by the simulation and have a spot', () => {
    const live = liveStates(station);
    for (const part of [...READABLE_PARTS, ...asked.map((a) => a.part)]) {
      expect(READABLE_PARTS, part).toContain(part);
      expect(live, part).toHaveProperty([part]);
      expect(
        SPOTS.some((s) => s.part === part),
        part
      ).toBe(true);
      expect(unitReadout(part, live[part], 0), part).not.toHaveLength(0);
    }
  });
});
