import { HOME, SEAT, SPOTS } from '@app/cctv/indoor/spots';
import type { Spot, Vec3 } from '@app/site3d/layout/site-layout';
import type { RoomControlId } from './room-controls';

/** A clickable place in the picture. With two corners it covers the thing between them. */
export interface Tag {
  to: string;
  text: string;
  at: Vec3;
  corners?: readonly [Vec3, Vec3];
  /** A button of the unit itself, instead of a way to a spot */
  control?: RoomControlId;
  /** Its name shows only under the pointer: units stand too close for all of them */
  isQuiet?: boolean;
}

const DOOR: Vec3 = [-3.96, 1.75, 1];
/** Where a tag hangs when that is not where one looks from the spot */
const HANGS_AT: Partial<Record<string, Vec3>> = {
  window: [-7.32, 1.75, 1.72],
  racks: [1.6, 1.75, 0.6],
  // Rack 2 stands behind rack 1 from most places, so its tag hangs higher
  'racks-2': [2.27, 1.8, 0.6],
  amplifiers: [2.62, 0.72, 0.5],
  'racks-rear': [2.9, 0.6, 0.9],
  'racks-2-rear': [2.9, 0.9, 0.9],
  bench: [-1.7, 1.45, -1.25],
};
const SCREENS: readonly [Vec3, Vec3] = [
  [-8.1, 0.82, -2.36],
  [-6.84, 1.24, -2.36],
];

/** The spots that stand in front of one unit of rack 1, close enough to read it */
export const CLOSE_SPOTS: readonly string[] = ['gpsdo', 'tx-modem', 'acu', 'redundancy'];

/** The front of rack 1, meters */
const FACE_Z = 0.311;
const onFace = (x: number, y: number, width: number, height: number): readonly [Vec3, Vec3] => [
  [x - width / 2, y - height / 2, FACE_Z],
  [x + width / 2, y + height / 2, FACE_Z],
];
const unitAt = (to: string, text: string, y: number, height: number): Tag => ({ to, text, at: [1.6, y, FACE_Z], corners: onFace(1.6, y, 0.46, height), isQuiet: true });
const UNITS: readonly Tag[] = [
  unitAt('gpsdo', 'GPS reference A', 1.875, 0.044),
  unitAt('tx-modem', 'Transmit modem 1', 1.519, 0.044),
  unitAt('acu', 'Antenna control unit', 1.231, 0.088),
  unitAt('redundancy', 'Redundancy controller', 1.075, 0.044),
];
/** The buttons of a unit that work, where they are on its front */
const BUTTONS: Partial<Record<string, readonly Tag[]>> = {
  redundancy: [
    { to: 'redundancy', control: 'hpa-local', text: 'Local', at: [1.7757, 1.0834, FACE_Z], corners: onFace(1.7757, 1.0834, 0.019, 0.016), isQuiet: true },
    { to: 'redundancy', control: 'hpa-remote', text: 'Remote', at: [1.7956, 1.0834, FACE_Z], corners: onFace(1.7956, 1.0834, 0.019, 0.016), isQuiet: true },
  ],
  acu: [{ to: 'acu', control: 'acu-power', text: 'Power switch', at: [1.4205, 1.234, FACE_Z], corners: onFace(1.4205, 1.234, 0.022, 0.03), isQuiet: true }],
};

const isRear = (id: string): boolean => id.endsWith('-rear');

/** What can be clicked from a spot: the other spots of the room, the computer, and the door */
export function tagsFrom(here: Pick<Spot, 'id' | 'room'>): Tag[] {
  // In front of a unit there is only the unit
  const close = SPOTS.find(({ id }) => id === here.id && CLOSE_SPOTS.includes(id));
  if (close) return [...(BUTTONS[here.id] ?? []), { to: 'racks', text: 'Step back', at: [1.44, close.look[1] - 0.09, FACE_Z] }];
  // The bench is behind the racks from the room's own spot, so its tag would hang on rack 1's
  const near = SPOTS.filter(
    ({ id, room }) =>
      room === here.room &&
      id !== here.id &&
      id !== SEAT &&
      id !== HOME &&
      !CLOSE_SPOTS.includes(id) &&
      id !== 'equipment' &&
      (id !== 'amplifiers' || here.id === 'racks-2') &&
      (id !== 'bench' || here.id !== 'equipment')
  );
  const tags: Tag[] = near.map(({ id, name, look }) => ({ to: id, text: name, at: isRear(id) && isRear(here.id) ? look : (HANGS_AT[id] ?? look) }));
  if (here.id === 'racks') tags.push(...UNITS);
  if (here.room === 'operations') tags.push({ to: SEAT, text: 'Sit down', at: [-7.47, 1.3, -2.36], corners: SCREENS });
  tags.push(here.room === 'operations' ? { to: 'equipment', text: 'Equipment room', at: DOOR } : { to: HOME, text: 'Operations room', at: DOOR });

  return tags;
}
