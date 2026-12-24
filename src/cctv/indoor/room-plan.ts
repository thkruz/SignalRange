import type { Spot } from '@app/site3d/layout/site-layout';
import { SITES, type StationSite, siteOfAssets, siteOfStation } from '@app/site3d/sites';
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

/** The station whose rooms these are now. Everything below follows `useRoomsOf`. */
export let SITE: StationSite = SITES['vt-01'];

/** Inside faces of the walls */
export const EQUIPMENT_ROOM = { ...SITE.rooms.equipment };
/** `entryZ` is the middle of the door to the yard, in the west wall */
export const OPS_ROOM = { ...SITE.rooms.ops };
/** The window in the front wall of the operations room, heights from the gravel */
export const OPS_WINDOW = { left: 0, right: 0, sill: 0, head: 0, glassZ: 0 };
/** The way between the rooms, through the shared wall */
export const ROOM_DOOR = { ...SITE.rooms.door };
/** Places to stand in the rooms, in their coordinates */
export const SPOTS: Spot[] = [];

/** The places of a station whose layout has been read, which go with the parts they are for */
const followed = new Map<StationSite, readonly Spot[]>();

/** Takes the rooms of a station, or of the one whose models are in this folder. Call it before anything of them is built. */
export function useRoomsOf(of: string | StationSite): StationSite {
  SITE = typeof of === 'string' ? siteOfAssets(of) : of;
  const { equipment, ops, window, door, spots } = SITE.rooms;
  Object.assign(EQUIPMENT_ROOM, equipment);
  Object.assign(OPS_ROOM, ops);
  Object.assign(OPS_WINDOW, window, { sill: SHELTER_FLOOR + window.sill, head: SHELTER_FLOOR + window.head });
  Object.assign(ROOM_DOOR, door);
  SPOTS.splice(0, SPOTS.length, ...(followed.get(SITE) ?? spots));

  return SITE;
}
useRoomsOf(SITE.assets);

/** The places as the layout of that station has them, now and whenever its rooms are shown again */
export function useSpots(site: StationSite, spots: readonly Spot[]): void {
  followed.set(site, spots);
  if (site === SITE) SPOTS.splice(0, SPOTS.length, ...spots);
}

/** The station whose rooms a yard shows. Two stations can have their models in one folder, so its id counts first. */
export const roomsSiteOf = ({ station, rooms }: Pick<CctvSite, 'station' | 'rooms'>): StationSite | undefined =>
  rooms ? (station && siteOfStation(station)) || siteOfAssets(rooms) : undefined;

export type RoomName = 'equipment' | 'operations';

/** From the coordinates of the rooms to those of the yard; null where the station has no rooms */
export function roomsToYard({ shelter, roomsAt, rooms }: Pick<CctvSite, 'shelter' | 'roomsAt' | 'rooms'>): Matrix4 | null {
  const at = shelter ?? roomsAt;
  if (!at || !rooms) return null;

  return new Matrix4().makeRotationY(at.turn).setPosition(at.east, GRAVEL + SHELTER_FLOOR, -at.north);
}
