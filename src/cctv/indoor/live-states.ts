import type { GroundStation } from '@app/assets/ground-station/ground-station';
import { antennaLockLabel, trackingModeLabel } from '@app/equipment/antenna/tracking-mode-label';
import { wrapAzimuthDeg } from '@app/pages/mission-control/az-display';
import { isHpaRadiating } from '@app/pages/mission-control/tabs/hpa-adapter';
import type { UnitState } from './unit-behavior';

type Equipment = Pick<GroundStation, 'antennas' | 'rfFrontEnds' | 'transmitters' | 'receivers'>;
/** Name of a satellite by its number, as the pages print it */
type NameOf = (noradId: number) => string | undefined;

/**
 * What the game knows about the equipment that stands in the rooms, by unit. Anything it does not know keeps its idle
 * look. The game changes its objects in place, so these are copies: a unit that kept the object itself would see no change.
 */
export function liveStates({ antennas, rfFrontEnds, transmitters, receivers }: Equipment, nameOf: NameOf = () => undefined): Record<string, UnitState> {
  const states: Record<string, UnitState> = {};
  const [antenna] = antennas;
  if (antenna) {
    const { state } = antenna;
    states.acu = {
      azimuth: wrapAzimuthDeg(state.azimuth),
      elevation: state.elevation,
      polarization: state.polarization,
      isPowered: state.isPowered,
      mode: trackingModeLabel(state),
      lock: antennaLockLabel(state),
      beaconCN: state.beaconCN,
      isMoving: state.isSlewing,
      isFaulted: state.isAcuAutomationFaulted,
      target: state.targetSatelliteId === null ? '' : (nameOf(state.targetSatelliteId) ?? ''),
    };
  }
  for (const [i, frontEnd] of rfFrontEnds.slice(0, 2).entries()) {
    const tag = 'AB'[i];
    const { hpa, buc, gpsdo, agc } = frontEnd.state;
    const { operatingState, warmupRemainingMs, isEnableRequested, isTripped, isLimiting } = frontEnd.hpaModule;
    states[`hpa.${tag}`] = {
      ...hpa,
      isRadiating: isHpaRadiating(frontEnd.hpaModule),
      operatingState,
      warmupRemaining: Math.ceil(warmupRemainingMs / 1000),
      warmupTotal: frontEnd.hpaWarmupS ?? undefined,
      isEnableRequested,
      isTripped,
      isLimiting,
    };
    states[`hpa-power.${tag}`] = { isPowered: hpa.isPowered };
    // Rounded as its display prints them, so that the face is drawn again only when a figure on it changes
    states[`rack-buc.${tag}`] = {
      isPowered: buc.isPowered,
      isMuted: buc.isMuted,
      isExtRefLocked: buc.isExtRefLocked,
      temperature: Math.round(buc.temperature),
      gain: Math.round(buc.gain * 10) / 10,
      outputPower: Math.round(buc.outputPower * 10) / 10,
    };
    states[`gpsdo.${tag}`] = { ...gpsdo };
    if (i === 0) states.agc = { ...agc };
  }
  const [onAir] = rfFrontEnds;
  if (onAir) {
    const { isLocal, isTripped } = onAir.hpaModule;
    // One front end is simulated and no LNB switch, so nothing is known about unit 2, the LNBs or automatic changeover
    states['redundancy-controller'] = {
      isRemote: !isLocal,
      faults: isTripped ? ['Summary', 'Unit 1'] : [],
      isSecondUnitKnown: false,
      isLnbKnown: false,
      isModeKnown: false,
    };
    if (rfFrontEnds.length === 1) {
      states['hpa.B'] = { isKnown: false };
      states['hpa-power.B'] = { isPowered: false };
      states['rack-buc.B'] = { isPowered: false };
    }
  }
  // Each amplifier blows out of the building, so the air intake is open while one of those the game knows has power
  if (rfFrontEnds.length > 0) states.room = { isAirMoving: rfFrontEnds.slice(0, 2).some((f) => f.state.hpa.isPowered) };
  for (const { modem_number, isPowered, isTransmitting, isTransmittingSwitchUp, isLoopback, isFaulted, ifSignal } of transmitters[0]?.state.modems ?? []) {
    states[`tx-modem.${modem_number}`] = { modem_number, isPowered, isTransmitting, isTransmittingSwitchUp, isLoopback, isFaulted, ifSignal: { ...ifSignal } };
  }
  for (const [i, receiver] of receivers.slice(0, 2).entries()) {
    const { modems } = receiver.state;
    states[`rx-modem.${'AB'[i]}`] = {
      isPowered: modems.some((m) => m.isPowered),
      receivers: modems.map((m) => {
        const { hasCarrier, hasLock } = m.isPowered ? receiver.getSignalsInBandwidth(m) : { hasCarrier: false, hasLock: false };

        return { hasCarrier, hasLock };
      }),
    };
  }

  return states;
}
