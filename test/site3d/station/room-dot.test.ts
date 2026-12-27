import { useRoomsOf } from '@app/cctv/indoor/room-plan';
import { SPOTS } from '@app/cctv/indoor/spots';
import { Walk } from '@app/cctv/indoor/walk';
import { SITES } from '@app/site3d/sites';
import { cornersOf, distanceTo } from '@app/site3d/station/faces';
import { hintsFor } from '@app/site3d/station/hints';
import { RoomDot } from '@app/site3d/station/room-dot';
import { tagsFrom } from '@app/site3d/station/tags';
import { PerspectiveCamera } from 'three';
import { describe, expect, it, vi } from 'vitest';

describe('the front of a thing', () => {
  const door = [
    [-4, 0, 0.5],
    [-4, 2, 1.5],
  ] as const;

  it('is met from either side, at the right distance, and missed beside it, over it and behind the player', () => {
    expect(distanceTo(door, [-1, 1, 1], [-1, 0, 0])).toBeCloseTo(3);
    expect(distanceTo(door, [-6, 1, 1], [1, 0, 0])).toBeCloseTo(2);
    expect(distanceTo(door, [-1, 1, 2], [-1, 0, 0])).toBeUndefined();
    expect(distanceTo(door, [-1, 3, 1], [-1, 0, 0])).toBeUndefined();
    expect(distanceTo(door, [-1, 1, 1], [1, 0, 0])).toBeUndefined();
    expect(distanceTo(door, [-1, 1, 1], [0, 0, 1])).toBeUndefined();
  });

  it('has its corners in order around it', () => {
    expect(cornersOf(door)).toEqual([
      [-4, 0, 0.5],
      [-4, 0, 1.5],
      [-4, 2, 1.5],
      [-4, 2, 0.5],
    ]);
  });
});

describe('RoomDot', () => {
  const at = (spot: string, toward?: readonly [number, number, number]) => {
    const walk = new Walk();
    walk.go(spot, true);
    if (toward) {
      const [x, y, z] = toward.map((v, i) => v - walk.position.toArray()[i]);
      Object.assign(walk, { yaw: Math.atan2(-x, -z), pitch: Math.atan2(y, Math.hypot(x, z)) });
    }
    const eye = new PerspectiveCamera();
    eye.aspect = 16 / 9;
    walk.apply(eye);
    const tags = tagsFrom(walk.spot).map((tag) => ({ tag, button: document.createElement('button') }));

    return { eye, tags, cables: [{ id: 'c1', name: 'Patch cord' }], width: 1600, height: 800, isAll: false, read: undefined, showCable: vi.fn() };
  };

  it('reaches every unit that can be read, from in front of the rack, in both stations', () => {
    for (const station of ['vt-01', 'gw-01'] as const) {
      useRoomsOf(SITES[station]);
      for (const id of ['gpsdo', 'tx-modem', 'acu']) {
        const unit = SPOTS.find((s) => s.id === id)!;
        const dot = new RoomDot();
        const scene = at('racks', [unit.look[0], unit.look[1], 0.311]);
        dot.point(scene, 0);
        expect(dot.aimed).toMatchObject({ tag: { to: id } });
        expect(scene.tags.filter(({ button }) => button.classList.contains('is-lit'))).toHaveLength(1);
        expect(dot.el.querySelectorAll('polygon')).toHaveLength(1);
      }
    }
    useRoomsOf(SITES['vt-01']);
  });

  it('takes a cable before the unit behind it, and the unit before a cable beside the dot', () => {
    const unit = SPOTS.find((s) => s.id === 'acu')!;
    const scene = at('racks', [unit.look[0], unit.look[1], 0.311]);
    const dot = new RoomDot();
    dot.point({ ...scene, cableAt: () => 'c1' }, 0);
    expect(dot.aimed).toEqual({ cable: 'c1' });
    expect(scene.showCable).toHaveBeenLastCalledWith('c1');
    expect(dot.el.textContent).toContain('Patch cord');
    const other = new RoomDot();
    other.point({ ...scene, cableAt: (x) => (x === 0 ? undefined : 'c1') }, 0);
    expect(other.aimed).toMatchObject({ tag: { to: 'acu' } });
  });

  it('asks for the cable once while the view stands still', () => {
    const scene = at('racks-rear');
    const cableAt = vi.fn(() => 'c1');
    const dot = new RoomDot();
    for (const ms of [0, 200, 400]) dot.point({ ...scene, cableAt }, ms);
    expect(cableAt).toHaveBeenCalledTimes(1);
  });

  it('lights everything while Tab is held, and nothing once the cursor is back', () => {
    const scene = { ...at('racks'), isAll: true };
    const dot = new RoomDot();
    dot.point(scene, 0);
    expect(scene.tags.every(({ button }) => button.classList.contains('is-lit'))).toBe(true);
    expect(scene.showCable).toHaveBeenLastCalledWith('c1');
    dot.clear(scene);
    expect(dot.aimed).toBeNull();
    expect(scene.tags.some(({ button }) => button.classList.contains('is-lit'))).toBe(false);
    expect(scene.showCable).toHaveBeenLastCalledWith();
  });
});

describe('the way back from a unit', () => {
  it('ends where the player looked before', () => {
    const walk = new Walk();
    walk.go('racks', true);
    walk.go('acu', true);
    walk.go('racks', false, { yaw: 0.4, pitch: -0.2 });
    for (let i = 0; i < 100; i++) walk.tick(0.05);
    expect([walk.yaw, walk.pitch]).toEqual([expect.closeTo(0.4), expect.closeTo(-0.2)]);
  });
});

describe('the hints of mouse look', () => {
  it('say what a click does, and stay as they were without it', () => {
    expect(hintsFor('mouse', 'room', 'on').map(([sign]) => sign)).toEqual(['Click', 'Arrows', 'Hold Tab', 'B C M', 'Esc']);
    expect(hintsFor('mouse', 'room', 'off')[0]).toEqual(['Click', 'Look around']);
    expect(hintsFor('touch', 'room', 'off')).toEqual(hintsFor('touch', 'room'));
    expect(hintsFor('pad', 'room', 'on')).toEqual(hintsFor('pad', 'room'));
  });
});
