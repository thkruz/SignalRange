/**
 * @file band - Where a question lies in the rooms, so that the unit it asks about stays in sight
 * @description Worked out from the camera of the place: the question takes the part of the picture under the unit.
 */

import { Walk } from '@app/cctv/indoor/walk';
import type { Spot } from '@app/site3d/layout/site-layout';
import { PerspectiveCamera, Vector3 } from 'three';

/** The strip of buttons under the picture, and the line of words at its foot */
export const DOCK_PX = 124;
export const LINE_PX = 28;
/** Below this height of the window a question also lies over the buttons, which come back when it is folded */
export const SHORT_PX = 620;
const GAP_PX = 10;
/** Part of the picture a question may take where the player stands at no unit */
const OPEN = 0.36;
/** An amplifier fills the picture. Its display and buttons are in the upper part. */
const LEAST = 0.3;
const MOST = 0.42;
/** Half the height of the unit in a close-up, meters */
const HALF_HEIGHT: Readonly<Record<string, number>> = { gpsdo: 0.022, 'tx-modem': 0.022, acu: 0.0441, redundancy: 0.022, amplifiers: 0.2 };

/** How much of the picture is free under the unit of a place, from 0 to 1 */
export function clearUnder(spot: Spot): number {
  const half = HALF_HEIGHT[spot.id];
  if (half === undefined) return OPEN;
  const camera = new PerspectiveCamera();
  const walk = new Walk();
  walk.go(spot.id, true);
  walk.apply(camera);
  const [x, y, z] = spot.look;

  return (new Vector3(x, y - half, z).project(camera).y + 1) / 2;
}

/** The band of a question, in layout pixels from the bottom of the window */
export function questionBand(spot: Spot, windowHeight: number): { bottom: number; height: number; isShort: boolean } {
  const picture = Math.max(0, windowHeight - DOCK_PX);
  const height = Math.round(picture * Math.min(MOST, Math.max(LEAST, clearUnder(spot)))) - GAP_PX;
  const isShort = windowHeight < SHORT_PX;

  return isShort ? { bottom: LINE_PX, height: height + DOCK_PX - LINE_PX, isShort } : { bottom: DOCK_PX, height, isShort };
}
