/**
 * @file room-log - Which unit in the station's rooms the player is standing at
 * @description The room reports it, the `unit-read` condition reads it. Free of three.js and of the simulation, so the
 * objectives work without the room. ObjectivesManager clears it when the mission ends.
 */

import type { PartKey } from '@app/site3d/layout/site-layout';

let at_: PartKey | null = null;

export const RoomLog = {
  /** The player has arrived at the spot for this unit. Call it on arrival, not while the camera is still moving. */
  arrive(part: PartKey): void {
    at_ = part;
  },

  /** The player has left the spot: walked on, sat down or closed the room */
  leave(): void {
    at_ = null;
  },

  isAt(part: PartKey): boolean {
    return at_ === part;
  },
};
