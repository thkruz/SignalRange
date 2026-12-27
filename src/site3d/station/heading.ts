/**
 * @file heading - Which place lies the way the player presses, as seen from where they look
 * @description Pure. As in a street view: up is where the player looks, down is behind them. A place that is round a
 * corner or through the door lies where the way to it begins, not behind the wall.
 */

import { HOME, SEAT } from '@app/cctv/indoor/spots';
import { type Aim, wayTo } from '@app/cctv/indoor/walk';
import type { Spot, Vec3 } from '@app/site3d/layout/site-layout';
import type { Direction } from './focus-move';
import { isAtRack1, nextPlaces, WALL_SCREEN } from './places';
import { CLOSE_SPOTS } from './tags';

const DEG = Math.PI / 180;
/** From where the player looks, to the left */
const TURN: Readonly<Record<Direction, number>> = { up: 0, left: 90 * DEG, down: 180 * DEG, right: -90 * DEG };
/** A place further off than this is not that way */
const LIMIT: Readonly<Record<Direction, number>> = { up: 50 * DEG, left: 60 * DEG, right: 60 * DEG, down: 75 * DEG };
/** Of two places that lie the same way, the nearer one. From here on, far is far. */
const PER_METER = 3 * DEG;
const FAR_M = 3;
/** The wall screen hangs over a desk, so it is meant only when the player looks at the screen itself: about half its width */
const ON_SCREEN = 9 * DEG;
/** A corner this near is already passed */
const PASSED_M = 0.4;

const isUnit = (id: string): boolean => CLOSE_SPOTS.includes(id);
const flat = (a: Vec3, b: Vec3): number => Math.hypot(b[0] - a[0], b[2] - a[2]);

/** Between the way the player looks and a point. The units of a rack lie over each other, so there the height counts as well. */
function angleTo(from: Vec3, { yaw, pitch }: Aim, to: Vec3, withHeight: boolean): number {
  const [x, y, z] = to.map((v, i) => v - from[i]);
  const up = withHeight ? pitch : 0;
  const rise = withHeight ? y : 0;
  const dot = -Math.sin(yaw) * Math.cos(up) * x + Math.sin(up) * rise - Math.cos(yaw) * Math.cos(up) * z;

  return Math.acos(Math.min(1, Math.max(-1, dot / Math.max(1e-6, Math.hypot(x, rise, z)))));
}

/**
 * Where a place is seen from here: the spot and what it shows, or the first corner of the way there. In front of a unit
 * only the spot counts, because the view of the rack shows that unit too.
 */
function pointsOf(here: Spot, spot: Spot): readonly Vec3[] {
  const corner = wayTo(here.eye, spot.eye).find((p) => flat(here.eye, p) > PASSED_M);
  if (corner) return [corner];

  return isUnit(here.id) ? [spot.eye] : [spot.eye, spot.look];
}

/** The place that the player goes to, or undefined when there is none that way */
export function placeTowards(spots: readonly Spot[], here: Spot, aim: Aim, direction: Direction): Spot | undefined {
  const near = new Set(nextPlaces(here.id));
  const heading: Aim = { yaw: aim.yaw + TURN[direction], pitch: aim.pitch };
  const from = here.eye;
  let best: Spot | undefined;
  let least = Number.POSITIVE_INFINITY;
  for (const spot of spots) {
    if (spot === here) continue;
    const unit = isUnit(spot.id);
    // A unit is what the player looks at; nobody walks sideways or backward to one
    if (unit ? direction !== 'up' || !isAtRack1(here.id) : !(near.has(spot.id) || (spot.id === SEAT && spot.room === here.room))) continue;
    const isScreen = spot.id === WALL_SCREEN;
    const byHeight = unit || isScreen;
    const off = Math.min(...(byHeight ? [spot.look] : pointsOf(here, spot)).map((p) => angleTo(from, heading, p, byHeight)));
    // In front of a unit another one is meant only when the player looks at that one
    if (off > (isScreen ? ON_SCREEN : LIMIT[direction]) || (unit && isUnit(here.id) && off >= angleTo(from, heading, here.look, true))) continue;
    const cost = off + Math.min(FAR_M, flat(from, spot.eye)) * PER_METER;
    if (cost < least) {
      least = cost;
      best = spot;
    }
  }

  // There is always a way back, but not from where the player begins
  return best ?? (direction === 'down' && here.id !== HOME ? spots.find(({ id }) => id === nextPlaces(here.id)[0]) : undefined);
}
