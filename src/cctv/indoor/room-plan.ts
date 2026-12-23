import { Matrix4 } from 'three';
import type { CctvSite } from '../cctv-sites';

/**
 * The rooms and the yard share one set of coordinates. The rooms are drawn in the shelter's: meters, x toward its east
 * end, z out of its front wall, y up from the floor of the rooms. The shelter's own height counts from the gravel.
 */

/** The gravel, meters below the foundation of the first dish */
export const GRAVEL = -0.12;
/** The floor of the rooms above the gravel: the shelter stands on piers */
export const SHELTER_FLOOR = 0.3;

/** Inside faces of the walls */
export const EQUIPMENT_ROOM = { west: -3.9, east: 3.9, north: -1.6, south: 1.6, height: 2.75 } as const;
/** `entryZ` is the middle of the door to the yard, in the west wall */
export const OPS_ROOM = { west: -9.42, east: -4.02, north: -2.8, south: 1.6, height: 2.75, entryZ: 0.7 } as const;
/** The window in the front wall of the operations room, heights from the gravel */
export const OPS_WINDOW = { left: -8.52, right: -6.12, sill: SHELTER_FLOOR + 0.95, head: SHELTER_FLOOR + 2.15, glassZ: 1.74 } as const;
/** The way between the rooms, through the shared wall */
export const ROOM_DOOR = { x: -3.96, z: 1, width: 0.92 } as const;

export type RoomName = 'equipment' | 'operations';

/** From the coordinates of the rooms to those of the yard; null where the station has no rooms */
export function roomsToYard({ shelter, rooms }: Pick<CctvSite, 'shelter' | 'rooms'>): Matrix4 | null {
  if (!shelter || !rooms) return null;

  return new Matrix4().makeRotationY(shelter.turn).setPosition(shelter.east, GRAVEL + SHELTER_FLOOR, -shelter.north);
}
