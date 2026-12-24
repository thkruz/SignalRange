import type { GroundStation } from '@app/assets/ground-station/ground-station';
import type { AppState } from './sync-manager';

/**
 * Put the saved equipment states back into a mission's ground stations.
 *
 * Matches by position: `GroundStation.sync()` checks the UUID, and those are new on every page load.
 * Saved equipment that the mission no longer has is ignored.
 */
export function restoreGroundStations(groundStations: readonly GroundStation[], states: AppState['groundStationStates']): void {
  states?.forEach((saved, index) => {
    const station = groundStations[index];
    const equipment = saved.equipment;
    if (!station || !equipment) return;

    // First: the equipment reads its signals as it is restored
    if (saved.fades) station.restoreFades(saved.fades);

    equipment.antennas?.forEach((state, i) => station.antennas[i]?.sync(state));
    // Includes the GPSDO, LNB, BUC, HPA and filter
    equipment.rfFrontEnds?.forEach((state, i) => station.rfFrontEnds[i]?.sync(state));
    equipment.spectrumAnalyzers?.forEach((state, i) => station.spectrumAnalyzers[i]?.sync(state));
    equipment.transmitters?.forEach((state, i) => station.transmitters[i]?.sync(state));
    equipment.receivers?.forEach((state, i) => station.receivers[i]?.sync(state));
  });
}
