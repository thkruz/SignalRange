import type { GroundStation } from '@app/assets/ground-station/ground-station';
import type { UnitState } from './unit-behavior';

/** What the game knows about the equipment that stands in the rooms, by unit. Anything it does not know keeps its idle look. */
export function liveStates({ antennas, rfFrontEnds, transmitters }: Pick<GroundStation, 'antennas' | 'rfFrontEnds' | 'transmitters'>): Record<string, UnitState> {
  const states: Record<string, UnitState> = {};
  const [antenna] = antennas;
  if (antenna) {
    const { azimuth, elevation, polarization, isPowered } = antenna.state;
    states.acu = { azimuth, elevation, polarization, isPowered };
  }
  for (const [i, frontEnd] of rfFrontEnds.slice(0, 2).entries()) {
    const tag = 'AB'[i];
    const { hpa, gpsdo, agc } = frontEnd.state;
    states[`hpa.${tag}`] = { ...hpa };
    states[`gpsdo.${tag}`] = { ...gpsdo };
    if (i === 0) states.agc = { ...agc };
  }
  for (const { modem_number, isPowered, isTransmitting, isTransmittingSwitchUp, isLoopback, isFaulted, ifSignal } of transmitters[0]?.state.modems ?? []) {
    states[`tx-modem.${modem_number}`] = { modem_number, isPowered, isTransmitting, isTransmittingSwitchUp, isLoopback, isFaulted, ifSignal };
  }

  return states;
}
