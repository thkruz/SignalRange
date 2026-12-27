import { EQUIPMENT_ROOM, OPS_ROOM, OPS_WINDOW, ROOM_DOOR, SHELTER_FLOOR, SPOTS, useRoomsOf, useSpots } from '@app/cctv/indoor/room-plan';
import { lightRecord, staleLight } from '@app/site3d/editor/light';
import { layoutText } from '@app/site3d/layout/layout-text';
import { moveLamp, moveWall, outsideWalls, setOpenings, shapeTrouble } from '@app/site3d/layout/room-shape';
import { bender } from '@app/site3d/layout/shell-bend';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { addSpot, changeSpot, removeSpot, renameSpotId, spotsOf } from '@app/site3d/layout/spots';
import { portInRoom } from '@app/site3d/layout/transform';
import { parseLayout, validate } from '@app/site3d/layout/validate';
import { SITES } from '@app/site3d/sites';
import { describe, expect, it } from 'vitest';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';
import before from './fixtures/rooms-before.json';

const catalog = catalogFile as unknown as PartsCatalog;
const names = ['vt-01', 'gw-01'] as const;
const good = <T extends { ok: boolean }>(edit: T): Extract<T, { ok: true }> => {
  if (!edit.ok) throw new Error(JSON.stringify(edit));

  return edit as Extract<T, { ok: true }>;
};
const why = (edit: { ok: boolean }): string => (edit as { reason?: { why?: string; code?: string } }).reason?.why ?? (edit as { reason?: { code?: string } }).reason?.code ?? '';
const layouts = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await SITES[n].layout()] as const))) as Record<(typeof names)[number], SiteLayout>;
const vt = layouts['vt-01'];

describe.each(names)('the rooms of %s from the layout file', (name) => {
  const layout = layouts[name];

  it('are what the code had', () => {
    const { modeled, ...rooms } = SITES[name].rooms;
    expect(rooms).toEqual(before[name]);
    expect(rooms).toMatchObject(modeled);
  });

  it('build the same walls, openings and places', () => {
    const was = before[name];
    const site = useRoomsOf(SITES[name].assets);
    useSpots(site, spotsOf(layout, catalog));
    expect({ ...EQUIPMENT_ROOM }).toEqual(was.equipment);
    expect({ ...OPS_ROOM }).toEqual(was.ops);
    expect({ ...ROOM_DOOR }).toEqual(was.door);
    expect({ ...OPS_WINDOW }).toEqual({ ...was.window, sill: SHELTER_FLOOR + was.window.sill, head: SHELTER_FLOOR + was.window.head });
    expect(SPOTS).toEqual(was.spots);
    expect(bender(layout.shape, 'equipment')).toBeNull();
    expect(bender(layout.shape, 'operations')).toBeNull();
    useRoomsOf(SITES['vt-01'].assets);
  });

  it('are valid, inside their walls and lit as they are', async () => {
    expect(shapeTrouble(layout.shape!)).toEqual([]);
    expect(outsideWalls(layout, catalog)).toEqual([]);
    expect(staleLight(await SITES[name].light(), layout, catalog).filter((p) => p.startsWith('shell '))).toEqual([]);
  });

  it('stay the same through the text of the file', () => {
    expect(JSON.parse(layoutText(layout))).toEqual(layout);
  });
});

describe('a layout file with a wrong room', () => {
  it('is refused with the place in the file', () => {
    const wrong = { ...vt, shape: { ...vt.shape, window: { ...vt.shape!.window, sill: 'low' } } };
    const parsed = parseLayout(wrong as unknown as SiteLayout, catalog);
    expect(parsed.ok).toBe(false);
    expect(JSON.stringify(parsed)).toContain('shape.window.sill');
  });
});

describe('walls and openings', () => {
  it('moves both faces of the wall between the rooms with its door', () => {
    const { shape } = good(moveWall(vt, catalog, 'ops', 'east', -4.52)).layout;
    expect([shape!.ops.east, shape!.door.x, shape!.equipment.west]).toEqual([-4.52, -4.46, -4.4]);
  });

  it('refuses rooms that cannot be', () => {
    expect(why(moveWall(vt, catalog, 'equipment', 'east', -3))).toContain('at least 2 m');
    expect(why(moveWall(vt, catalog, 'ops', 'west', -8))).toContain('window');
    expect(why(setOpenings(vt, { sill: 2 }))).toContain('at least 0.4 m');
    expect(why(setOpenings(vt, { doorZ: 1.5 }))).toContain('corners');
    expect(why(moveLamp(vt, 'equipment', 0, 9))).toContain('light');
  });

  it('bends the shell at the wall and at the window only', () => {
    const { layout } = good(setOpenings(good(moveWall(vt, catalog, 'ops', 'south', 2)).layout, { left: -8.82 }));
    const bend = bender(layout.shape, 'operations')!;
    expect(bend([-8.52, 1, 1.6]).map((n) => +n.toFixed(4))).toEqual([-0.3, 0, 0.4]);
    expect(bend([-6.12, 1, 1.6]).map((n) => +n.toFixed(4))).toEqual([0, 0, 0.4]);
    expect(bend([-6.7, 0, 0])).toEqual([0, 0, 0]);
    expect(bender(layout.shape, 'equipment')).toBeNull();
  });

  it('takes the wall sockets along', () => {
    const at = (layout: SiteLayout) => {
      const port = portInRoom(layout, catalog, 'room:Electrical panel');
      if (!port.ok) throw new Error('no port');

      return port.at;
    };
    const wide = good(moveWall(vt, catalog, 'equipment', 'south', 2)).layout;
    expect(at(wide)[2] - at(vt)[2]).toBeCloseTo(0.4);
    expect(at(wide)[0]).toBeCloseTo(at(vt)[0]);
  });

  it('lists the light of the changed room as out of date', () => {
    const wide = good(moveWall(vt, catalog, 'equipment', 'east', 4.2)).layout;
    expect(staleLight(lightRecord(vt, catalog), wide, catalog)).toEqual(['shell equipment', 'climbing-kit']);
    expect(staleLight(lightRecord(vt, catalog), good(moveLamp(vt, 'ops', 1, -5, 0)).layout, catalog)).toEqual([
      'shell operations',
      ...[3, 4, 5, 6].map((n) => `ceiling-panel-soft.${n}`),
    ]);
  });

  it('lists what is left outside, and the layout still opens', () => {
    const small = good(moveWall(good(moveLamp(vt, 'equipment', 2, 2)).layout, catalog, 'equipment', 'east', 2.2)).layout;
    const out = outsideWalls(small, catalog).map((p) => p.subject);
    expect(out).toContain('rack-2');
    expect(out.some((s) => vt.routes.some((r) => r.id === s))).toBe(true);
    expect(validate(small, catalog).filter((p) => p.code === 'outside-walls')).toHaveLength(out.length);
    expect(parseLayout(JSON.parse(layoutText(small)), catalog).ok).toBe(true);
  });
});

describe('camera spots', () => {
  const lifted: SiteLayout = { ...vt, racks: vt.racks.map((r) => (r.id === 'rack-1' ? { ...r, at: [r.at[0] + 0.5, r.at[1], r.at[2]] } : r)) };
  const now = (layout: SiteLayout, id: string) => spotsOf(layout, catalog).find((s) => s.id === id)!;

  it('are added in the room they stand in', () => {
    const { layout, id } = good(addSpot(vt, catalog, { name: 'By the window', eye: [-7, 1.6, 0], look: [-7, 1.4, 1.6] }));
    expect(id).toBe('by-the-window');
    expect(now(layout, id)).toMatchObject({ room: 'operations', name: 'By the window' });
    expect(good(addSpot(layout, catalog, { name: 'By the window', eye: [1, 1.6, 1], look: [1, 1, 0] })).id).toBe('by-the-window-2');
    expect(parseLayout(JSON.parse(layoutText(layout)), catalog).ok).toBe(true);
  });

  it('are moved to where one looks from now, also when their part has moved', () => {
    const { layout } = good(changeSpot(lifted, catalog, 'gpsdo', { eye: [2.1, 1.8, 0.9] }));
    expect(now(layout, 'gpsdo').eye.map((n) => +n.toFixed(4))).toEqual([2.1, 1.8, 0.9]);
    expect(layout.shape!.written).toEqual(vt.shape!.written);
    // Back at its old place, the part takes the spot with it
    expect(now({ ...layout, racks: vt.racks }, 'gpsdo').eye[0]).toBeCloseTo(1.6);
  });

  it('for a part without a spot go with it from then on', () => {
    const { layout, id } = good(addSpot(vt, catalog, { name: 'Switch', eye: [1.6, 1.5, 1], look: [1.6, 1.4, 0.3], part: 'net-switch.A' }));
    expect(layout.shape!.written['net-switch.A']).toBeDefined();
    expect(now({ ...layout, racks: lifted.racks }, id).eye[0]).toBeCloseTo(2.1);
  });

  it('in use keep their id and cannot be deleted', () => {
    const use = 'The game goes there by its id';
    expect(why(removeSpot(vt, 'gpsdo', use))).toBe(use);
    expect(why(renameSpotId(vt, 'gpsdo', 'clock', use))).toBe(use);
    expect(good(changeSpot(vt, catalog, 'gpsdo', { name: 'Clock' })).layout.spots.find((s) => s.id === 'gpsdo')?.name).toBe('Clock');
  });

  it('that are free get another id or go, with their tag', () => {
    const renamed = good(renameSpotId(vt, 'racks', 'front', undefined)).layout;
    expect(renamed.shape!.hangs.front).toEqual(vt.shape!.hangs.racks);
    expect(why(renameSpotId(vt, 'racks', 'Bad id', undefined))).toContain('small letters');
    const gone = good(removeSpot(vt, 'racks', undefined)).layout;
    expect([gone.spots.length, gone.shape!.hangs.racks]).toEqual([vt.spots.length - 1, undefined]);
  });
});
