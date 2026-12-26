/**
 * @file heading.test - The arrow keys go to the place that lies that way from where the player looks
 */
import { useRoomsOf } from '@app/cctv/indoor/room-plan';
import { SPOTS } from '@app/cctv/indoor/spots';
import { type Aim, facing } from '@app/cctv/indoor/walk';
import { SITES } from '@app/site3d/sites';
import type { Direction } from '@app/site3d/station/focus-move';
import { placeTowards } from '@app/site3d/station/heading';
import { beforeEach, describe, expect, it } from 'vitest';

const spotOf = (id: string) => {
  const spot = SPOTS.find((s) => s.id === id);
  if (!spot) throw new Error(`no spot ${id}`);

  return spot;
};
/** `at`: the point looked at. Without it the player looks as on arrival. */
const from = (id: string, direction: Direction, at?: readonly [number, number, number]): string | undefined => {
  const here = spotOf(id);
  const aim: Aim = facing(at ? { ...here, look: at } : here);

  return placeTowards(SPOTS, here, aim, direction)?.id;
};

describe.each(['vt-01', 'gw-01'] as const)('the arrow keys in %s', (site) => {
  beforeEach(() => useRoomsOf(SITES[site].assets));

  it('go to the window when the player looks at it, and back into the room from there', () => {
    expect(from('operations', 'up', spotOf('window').look)).toBe('window');
    expect(from('window', 'down')).toBe('operations');
  });

  it('go to the wall screen when the player looks at it, and back', () => {
    expect(from('operations', 'up', spotOf('wall-screen').look)).toBe('wall-screen');
    expect(from('wall-screen', 'down')).toBe('operations');
  });

  it('go to what the player looks at', () => {
    expect(from('operations', 'up')).toBe('workstation');
    expect(from('equipment', 'up', spotOf('racks').look)).toBe('racks');
    expect(from('equipment', 'up', spotOf('bench').look)).toBe('bench');
    for (const unit of ['gpsdo', 'tx-modem', 'acu']) expect(from('racks', 'up', spotOf(unit).look)).toBe(unit);
  });

  it('step back from a unit, and stay in front of it on the way ahead', () => {
    for (const unit of ['gpsdo', 'tx-modem', 'acu']) {
      expect(from(unit, 'down')).toBe('racks');
      expect(from(unit, 'up')).toBeUndefined();
    }
  });

  it('go through the door when the player looks at the door, and not at the wall before the other room', () => {
    const [x, y, z] = [spotOf('operations').eye[0], 1.4, 0.9];
    expect(from('operations', 'up', [x + 0.7, y, z + 1])).toBe('equipment');
    expect(from('operations', 'up', [x, y, -3])).not.toBe('equipment');
    expect(from('bench', 'left')).toBe('operations');
  });

  it('give the opposite key when the player turns round', () => {
    const { eye, look } = spotOf('window');
    const back = [2 * eye[0] - look[0], look[1], 2 * eye[2] - look[2]] as const;
    expect(from('window', 'up', back)).toBe('operations');
  });

  it('always have a way back', () => {
    for (const { id } of SPOTS) if (id !== 'operations') expect([id, from(id, 'down')]).not.toEqual([id, undefined]);
    // What is ahead is not behind as well
    expect(from('operations', 'down', spotOf('window').look)).not.toBe('window');
    expect(from('racks', 'down')).toBe('equipment');
    expect(from('equipment', 'down')).toBe('operations');
  });

  it('reach every place without the mouse, or with a turn of the head', () => {
    const seen = new Set(['operations']);
    for (const id of seen) {
      for (let turn = 0; turn < 24; turn++) {
        const { eye } = spotOf(id);
        const angle = (turn * Math.PI) / 12;
        for (const y of [-0.8, -0.4, 0, 0.4, 0.8]) {
          const next = from(id, 'up', [eye[0] + Math.cos(angle), eye[1] + y, eye[2] + Math.sin(angle)]);
          if (next) seen.add(next);
        }
      }
    }
    expect([...seen].sort()).toEqual(SPOTS.map(({ id }) => id).sort());
  });
});
