/**
 * @file lamps - Keeps the ceiling lights and their drawn fittings together
 * @description A light of the game stands for one or more fittings in the ceiling: every fitting belongs to the nearest
 * light of its room. The lights of the equipment room are in one row, so they follow only along x.
 */
import type { PlacedItem, RoomShape, SiteLayout, Vec3 } from './site-layout';

export type LampRoom = 'equipment' | 'ops';

const FITTING = /^ceiling-panel/u;
export const FITTING_OF: Readonly<Record<LampRoom, string>> = { equipment: 'ceiling-panel', ops: 'ceiling-panel-soft' };
const CLEAR = 0.05;

const tidy = (n: number): number => Math.round(n * 1e4) / 1e4;
export const roomIdOf = (room: LampRoom): string => (room === 'ops' ? 'operations' : 'equipment');
export const lampCount = (shape: RoomShape, room: LampRoom): number => (room === 'equipment' ? shape.ceilingX : shape.opsLamps).length;
/** Every light casts shadows from a picture of its own, and the shaders have no room for another: no more than the rooms were made with */
export const lampLimit = (shape: RoomShape, room: LampRoom): number => (room === 'equipment' ? shape.modeled.ceilingX : shape.modeled.opsLamps).length;

const isFitting = (item: PlacedItem): boolean => item.on === undefined && FITTING.test(item.model);

/** The fittings of one light */
export function fittingsOf({ shape, items }: SiteLayout, room: LampRoom, index: number): PlacedItem[] {
  if (!shape) return [];
  const far = ({ at: [x, , z] }: PlacedItem, i: number): number =>
    room === 'equipment' ? Math.abs(x - shape.ceilingX[i]) : Math.hypot(x - shape.opsLamps[i][0], z - shape.opsLamps[i][1]);
  const lamps = [...Array(lampCount(shape, room)).keys()];

  return items.filter((item) => isFitting(item) && item.room === roomIdOf(room) && lamps.reduce((best, i) => (far(item, i) < far(item, best) ? i : best), 0) === index);
}

/** After fittings moved from their places in `before`: each light goes as far as its fittings went on average, and stays in its room */
export function lampsAfterFittings(before: SiteLayout, after: SiteLayout): SiteLayout {
  const { shape } = after;
  if (!before.shape || !shape || before.items === after.items) return after;
  const now = new Map(after.items.map((i) => [i.part, i.at]));
  const step = (room: LampRoom, index: number): Vec3 => {
    const own = fittingsOf(before, room, index);
    const sum = [0, 1, 2].map((k) => own.reduce((all, i) => all + (now.get(i.part) ?? i.at)[k] - i.at[k], 0) / Math.max(1, own.length));

    return sum as unknown as Vec3;
  };
  const inside = (n: number, low: number, high: number): number => tidy(Math.min(high - CLEAR, Math.max(low + CLEAR, n)));
  const { equipment, ops } = shape;
  const ceilingX = shape.ceilingX.map((x, i) => {
    const [dx] = step('equipment', i);

    return dx === 0 ? x : inside(x + dx, equipment.west, equipment.east);
  });
  const opsLamps = shape.opsLamps.map(([x, z], i): readonly [number, number] => {
    const [dx, , dz] = step('ops', i);

    return dx === 0 && dz === 0 ? [x, z] : [inside(x + dx, ops.west, ops.east), inside(z + dz, ops.north, ops.south)];
  });
  if (JSON.stringify([ceilingX, opsLamps]) === JSON.stringify([shape.ceilingX, shape.opsLamps])) return after;

  return { ...after, shape: { ...shape, ceilingX, opsLamps } };
}

/** Moves the fittings of one light */
export function moveFittings(layout: SiteLayout, room: LampRoom, index: number, dx: number, dz: number): SiteLayout {
  const own = new Set(fittingsOf(layout, room, index));

  return { ...layout, items: layout.items.map((i) => (own.has(i) ? { ...i, at: [tidy(i.at[0] + dx), i.at[1], tidy(i.at[2] + dz)] } : i)) };
}
