import { ROOM_DOOR, SITE } from '@app/cctv/indoor/room-plan';
import { HOME, SEAT, SPOTS } from '@app/cctv/indoor/spots';
import type { Spot, Vec3 } from '@app/site3d/layout/site-layout';
import type { Face } from './faces';
import type { RoomControlId } from './room-controls';

/** A clickable place in the picture. With two corners it covers the thing between them. */
export interface Tag {
  to: string;
  text: string;
  at: Vec3;
  corners?: Face;
  /** The thing its name hangs on, for whoever points with the dot. It has no button over it. */
  face?: Face;
  /** A button of the unit itself, instead of a way to a spot */
  control?: RoomControlId;
  /** Its name shows only under the pointer: units stand too close for all of them */
  isQuiet?: boolean;
}

/** The spots that stand in front of one unit of rack 1, close enough to read it */
export const CLOSE_SPOTS: readonly string[] = ['gpsdo', 'tx-modem', 'acu', 'redundancy'];

/** The front of rack 1, meters */
const FACE_Z = 0.311;
const onFace = (x: number, y: number, width: number, height: number): readonly [Vec3, Vec3] => [
  [x - width / 2, y - height / 2, FACE_Z],
  [x + width / 2, y + height / 2, FACE_Z],
];
/** Where a unit stands is given for Vermont's rack 1 and moved to where this station's rack 1 is */
const inRack = ([x, y, z]: Vec3): Vec3 => [x + SITE.rooms.rackX - 1.6, y, z];
const moved = (tag: Tag): Tag => ({ ...tag, at: inRack(tag.at), corners: tag.corners && [inRack(tag.corners[0]), inRack(tag.corners[1])] });
const unitAt = (to: string, text: string, y: number, height: number): Tag => ({ to, text, at: [1.6, y, FACE_Z], corners: onFace(1.6, y, 0.46, height), isQuiet: true });
const UNITS: readonly Tag[] = [
  unitAt('gpsdo', 'GPSDO A', 1.875, 0.044),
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

/** The fronts of the places. A rack stands where its name hangs. Doors reach from the floor to the lintel. */
function faceOf(id: string): Face | undefined {
  const { hangs, window: pane } = SITE.rooms;
  const at = hangs[id];
  if (id === 'window')
    return [
      [pane.left, pane.sill, pane.glassZ],
      [pane.right, pane.head, pane.glassZ],
    ];
  if (!at) return undefined;
  const around = (width: number, bottom: number, top: number, z: number): Face => [
    [at[0] - width / 2, bottom, z],
    [at[0] + width / 2, top, z],
  ];
  if (id === 'wall-screen') {
    // The name hangs over the middle of the screen, which is on the north wall or on the west one
    const spot = SPOTS.find((s) => s.id === id);
    const isWest = spot !== undefined && Math.abs(spot.look[0] - spot.eye[0]) > Math.abs(spot.look[2] - spot.eye[2]);
    const [x, z] = isWest ? [0, 0.62] : [0.62, 0];

    return [
      [at[0] - x, at[1] - 0.78, at[2] - z],
      [at[0] + x, at[1] - 0.08, at[2] + z],
    ];
  }
  if (id === 'racks') return around(0.58, 0.1, 1.94, FACE_Z);
  if (id === 'racks-2') return around(0.73, 0.1, 1.94, FACE_Z);

  return id === 'bench' ? around(1.5, 0.7, 1.35, at[2]) : undefined;
}
const doorFace = (): Face => [
  [ROOM_DOOR.x, 0, ROOM_DOOR.z - ROOM_DOOR.width / 2],
  [ROOM_DOOR.x, 2.05, ROOM_DOOR.z + ROOM_DOOR.width / 2],
];

const isRear = (id: string): boolean => id.endsWith('-rear');

/** What can be clicked from a spot: the other spots of the room, the computer, and the door */
export function tagsFrom(here: Pick<Spot, 'id' | 'room'>): Tag[] {
  // In front of a unit there is only the unit: the way back is a button beside it
  if (CLOSE_SPOTS.includes(here.id)) return (BUTTONS[here.id] ?? []).map(moved);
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
  const { hangs, screens, door } = { ...SITE.rooms, door: [ROOM_DOOR.x, 1.75, ROOM_DOOR.z] as Vec3 };
  const tags: Tag[] = near.map(({ id, name, look }) => ({
    to: id,
    text: name,
    at: isRear(id) && isRear(here.id) ? look : (hangs[id] ?? look),
    face: isRear(here.id) ? undefined : faceOf(id),
  }));
  if (here.id === 'racks') tags.push(...UNITS.filter(({ to }) => SPOTS.some(({ id }) => id === to)).map(moved));
  if (here.room === 'operations') tags.push({ to: SEAT, text: 'Sit down', at: [(screens[0][0] + screens[1][0]) / 2, 1.3, (screens[0][2] + screens[1][2]) / 2], corners: screens });
  tags.push(
    here.room === 'operations' ? { to: 'equipment', text: 'Equipment room', at: door, face: doorFace() } : { to: HOME, text: 'Operations room', at: door, face: doorFace() }
  );

  return tags;
}
