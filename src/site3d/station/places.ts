/**
 * @file places - Which buttons the room shows from where the player stands
 * @description The bar holds only the next places. The whole list is one button away, and the units of a rack are
 * offered at that rack alone.
 */

import { HOME, SEAT } from '@app/cctv/indoor/spots';
import { CLOSE_SPOTS } from './tags';

/** In front of the station's wall screen, close enough to read it */
export const WALL_SCREEN = 'wall-screen';

/** The first one is the way back */
const NEXT: Readonly<Record<string, readonly string[]>> = {
  [HOME]: ['window', WALL_SCREEN, 'equipment'],
  window: [HOME],
  [WALL_SCREEN]: [HOME],
  [SEAT]: [HOME],
  equipment: [HOME, 'racks', 'racks-2', 'bench'],
  racks: ['equipment', 'racks-2', 'racks-rear'],
  'racks-rear': ['racks', 'racks-2-rear'],
  'racks-2': ['equipment', 'racks', 'amplifiers', 'racks-2-rear'],
  'racks-2-rear': ['racks-2', 'racks-rear'],
  amplifiers: ['equipment', 'racks-2'],
  bench: ['equipment', HOME],
};
/** The spots that the game goes to by their id */
export const NAMED_SPOTS: ReadonlySet<string> = new Set([...Object.keys(NEXT), ...CLOSE_SPOTS]);

/** The places that somebody walks to from here without passing another one, the way back first */
export const nextPlaces = (here: string): readonly string[] => NEXT[here] ?? (CLOSE_SPOTS.includes(here) ? ['racks', 'racks-2'] : []);

/** The places with a button on the bar: here, the next ones, and the computer from anywhere */
export function placesFrom(here: string): ReadonlySet<string> {
  return new Set([here, ...nextPlaces(here), SEAT]);
}

/** Whether the units of rack 1 are within reach */
export const isAtRack1 = (here: string): boolean => here === 'racks' || CLOSE_SPOTS.includes(here);
