/** @file spot-use - What goes to a camera spot by its id, so that the spot must stay */

import type { PartKey, SiteLayout } from '../layout/site-layout';
import { NAMED_SPOTS } from '../station/places';
import { ROOM_CONTROLS } from '../station/room-controls';
import { namesOf, type StationMission } from './mission-parts';

/** Why a spot cannot be deleted or get another id, or nothing when it can. `needs` has the missions of each part. */
export function spotUse(layout: SiteLayout, id: string, needs: ReadonlyMap<PartKey, readonly StationMission[]>, missions: number): string | undefined {
  const spot = layout.spots.find((s) => s.id === id);
  if (!spot) {
    return undefined;
  }
  const control = ROOM_CONTROLS.find((c) => c.spot === id);
  const users = needs.get(spot.part ?? id) ?? [];
  const by = users.length > 0 ? `, and ${namesOf(users, missions)} ${users.length === 1 ? 'needs' : 'need'} it` : '';
  const stays = 'It cannot be deleted and its id stays';
  if (control) {
    return `The game uses the camera spot "${id}" by its id for a control in the room${by}. ${stays}`;
  }
  if (NAMED_SPOTS.has(id)) {
    return `The game goes to the camera spot "${id}" by its id${by}. ${stays}`;
  }
  const isOnly = spot.part !== undefined && !layout.spots.some((s) => s !== spot && s.part === spot.part);

  return isOnly && users.length > 0 ? `"${id}" is the only camera spot of ${spot.part}${by}. ${stays}` : undefined;
}
