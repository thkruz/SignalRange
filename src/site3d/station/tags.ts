import { HOME, SEAT, SPOTS } from '@app/cctv/indoor/spots';
import type { Spot, Vec3 } from '@app/site3d/layout/site-layout';

/** A clickable place in the picture. With two corners it covers the thing between them. */
export interface Tag {
  to: string;
  text: string;
  at: Vec3;
  corners?: readonly [Vec3, Vec3];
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

const isRear = (id: string): boolean => id.endsWith('-rear');

/** What can be clicked from a spot: the other spots of the room, the computer, and the door */
export function tagsFrom(here: Pick<Spot, 'id' | 'room'>): Tag[] {
  // The bench is behind the racks from the room's own spot, so its tag would hang on rack 1's
  const near = SPOTS.filter(
    ({ id, room }) =>
      room === here.room &&
      id !== here.id &&
      id !== SEAT &&
      id !== HOME &&
      id !== 'equipment' &&
      (id !== 'amplifiers' || here.id === 'racks-2') &&
      (id !== 'bench' || here.id !== 'equipment')
  );
  const tags: Tag[] = near.map(({ id, name, look }) => ({ to: id, text: name, at: isRear(id) && isRear(here.id) ? look : (HANGS_AT[id] ?? look) }));
  if (here.room === 'operations') tags.push({ to: SEAT, text: 'Sit down', at: [-7.47, 1.3, -2.36], corners: SCREENS });
  tags.push(here.room === 'operations' ? { to: 'equipment', text: 'Equipment room', at: DOOR } : { to: HOME, text: 'Operations room', at: DOOR });

  return tags;
}
