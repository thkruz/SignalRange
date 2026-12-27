/**
 * @file shell-bend - What the shell of a room does when the shape of the room changes
 * @description The shells are models that were made for one shape (`modeled`). `bender` says how far any place in a
 * shell goes when the shape differs. The drawn walls and the wall sockets both ask it, so they stay together.
 */
import type { RoomBox, RoomShape, ShellShape, Vec3 } from './site-layout';

/** What stands or hangs this near a wall goes with the wall, meters */
const NEAR = 0.45;
/** The frame round an opening */
const FRAME = 0.12;
/** Doors are of one height: top of the frame */
const DOOR_TOP = 2.13;

/** How far a place in the shell goes. `half` is half the size of a thing that must stay in one piece, around `at`. */
export type Bend = (at: Vec3, half?: Vec3) => Vec3;

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Between two edges that moved, in proportion; beyond them, with the nearer one */
const between = (v: number, [a, b]: readonly [number, number], [a2, b2]: readonly [number, number]): number => {
  if (v <= a) return a2 - a;
  if (v >= b) return b2 - b;

  return a2 + ((v - a) / (b - a)) * (b2 - a2) - v;
};
/** With the wall it is near; else where it is, or as far as the walls now let it */
const alongWalls = (v: number, half: number, [a, b]: readonly [number, number], [a2, b2]: readonly [number, number]): number => {
  if (v <= a + NEAR) return a2 - a;
  if (v >= b - NEAR) return b2 - b;

  return Math.max(a2 + half, Math.min(b2 - half, v)) - v;
};
export const doorEdges = ({ door }: ShellShape): [number, number] => [door.z - door.width / 2, door.z + door.width / 2];

/** The shape of a shell that differs from its model; null where the model fits as it is */
export function bender(shape: RoomShape | undefined, room: string): Bend | null {
  if (!shape || (room !== 'equipment' && room !== 'operations')) return null;
  const was = shape.modeled;
  const isOps = room === 'operations';
  if (isSame(shellOf(was, room), shellOf(shape, room))) return null;
  const [old, now]: [RoomBox, RoomBox] = isOps ? [was.ops, shape.ops] : [was.equipment, shape.equipment];
  const isInWindow = ([x, y, z]: Vec3): boolean =>
    isOps && z > old.south - NEAR && x > was.window.left - FRAME && x < was.window.right + FRAME && y > was.window.sill - FRAME && y < was.window.head + FRAME;

  return (at, half = [0, 0, 0]) => {
    const [x, y, z] = at;
    let by: [number, number, number] = [
      alongWalls(x, half[0], [old.west, old.east], [now.west, now.east]),
      y > old.height - NEAR ? now.height - old.height : 0,
      alongWalls(z, half[2], [old.north, old.south], [now.north, now.south]),
    ];
    if (isInWindow(at)) {
      by = [
        between(x, [was.window.left, was.window.right], [shape.window.left, shape.window.right]),
        between(y, [was.window.sill, was.window.head], [shape.window.sill, shape.window.head]),
        by[2],
      ];
    }
    const [from, to] = [doorEdges(was), doorEdges(shape)];
    const isAtSharedWall = isOps ? x > old.east - NEAR : x < old.west + NEAR;
    if (isAtSharedWall && y < DOOR_TOP + FRAME && z > from[0] - FRAME && z < from[1] + FRAME) by[2] = between(z, from, to);
    const entry = was.ops.entryZ;
    if (isOps && x < old.west + NEAR && y < DOOR_TOP + FRAME && Math.abs(z - entry) < was.door.width / 2 + FRAME) by[2] = shape.ops.entryZ - entry;

    return by;
  };
}

/** The numbers that one shell follows */
export function shellOf(shape: ShellShape, room: string): unknown[] {
  const { equipment, ops, window, door, ceilingX, opsLamps } = shape;

  return room === 'equipment'
    ? [boxOf(equipment), door.z, door.width, ceilingX]
    : [boxOf(ops), ops.entryZ, window.left, window.right, window.sill, window.head, door.z, door.width, opsLamps];
}
const boxOf = ({ west, east, north, south, height }: RoomBox): number[] => [west, east, north, south, height];
