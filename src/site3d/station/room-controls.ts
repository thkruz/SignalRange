/**
 * @file room-controls - The controls of the units in the rooms that work
 * @description Each one calls what the simulation already does, and only while an active step of the mission lists it, so
 * that nobody upsets a mission that knows nothing of the rooms. At any other time they answer "Leave this as it is".
 */

import type { GroundStation } from '@app/assets/ground-station/ground-station';
import type { Objective, ObjectiveState } from '@app/objectives/objective-types';

export const LEAVE_IT = 'Leave this as it is.';

export const ROOM_CONTROLS = [
  { id: 'hpa-local', spot: 'redundancy', label: 'Local', said: 'Amplifier control is Local.' },
  { id: 'hpa-remote', spot: 'redundancy', label: 'Remote', said: 'Amplifier control is Remote.' },
  { id: 'acu-power', spot: 'acu', label: 'ACU power switch', said: 'ACU power switch pressed.' },
] as const;

export type RoomControlId = (typeof ROOM_CONTROLS)[number]['id'];

/** What of a step says which controls it needs */
export type RoomStep = Pick<Objective, 'conditions' | 'failWhen'>;

/** Steps a browser test declares as active. Empty in the game. */
export const testRoomSteps: RoomStep[] = [];

const all = ({ conditions, failWhen }: RoomStep) => (failWhen ? [...conditions, failWhen] : conditions);
const usesHpaControl = (step: RoomStep): boolean => all(step).some(({ type }) => type === 'hpa-control-set');
/** A step that sends the player to read the ACU and fails when it is switched off: the switch is there to be left alone */
const usesAcuSwitch = ({ conditions, failWhen }: RoomStep): boolean =>
  failWhen?.type === 'equipment-not-powered' && failWhen.params?.equipment === 'antenna' && conditions.some(({ type, params }) => type === 'unit-read' && params?.part === 'acu');

/** Whether a mission cannot be finished without the rooms */
export function needsRoom(objectives: readonly RoomStep[]): boolean {
  return objectives.some((step) => all(step).some(({ type }) => type === 'unit-read' || type === 'hpa-control-set'));
}

export interface RoomControls {
  /** Whether a button shows as pressed */
  isOn(id: RoomControlId): boolean;
  /** Works the control, and says what happened */
  press(id: RoomControlId): string;
}

export function roomControls(station: Pick<GroundStation, 'antennas' | 'rfFrontEnds'>, objectives: () => readonly ObjectiveState[]): RoomControls {
  const hpa = () => station.rfFrontEnds[0]?.hpaModule;
  const isListed = (id: RoomControlId): boolean => {
    const active = objectives().filter((o) => o.isActive && !o.isCompleted && !o.isFailed);

    return [...active.map((o) => o.objective), ...testRoomSteps].some(id === 'acu-power' ? usesAcuSwitch : usesHpaControl);
  };

  return {
    isOn(id) {
      if (id === 'acu-power') return station.antennas[0]?.state.isPowered === true;

      return hpa()?.isLocal === (id === 'hpa-local');
    },
    press(id) {
      if (!isListed(id)) return LEAVE_IT;
      if (id === 'acu-power') station.antennas[0]?.handlePowerToggle();
      else hpa()?.handleControlPlaceChange(id === 'hpa-local');

      return ROOM_CONTROLS.find((c) => c.id === id)?.said ?? '';
    },
  };
}
