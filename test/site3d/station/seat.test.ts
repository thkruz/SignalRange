import { HOME, SEAT, SPOTS } from '@app/cctv/indoor/spots';
import { Walk } from '@app/cctv/indoor/walk';
import { nextSeat } from '@app/site3d/station/seat';
import { startsSeated } from '@app/site3d/station/start-seat';
import { CLOSE_SPOTS, tagsFrom } from '@app/site3d/station/tags';
import { describe, expect, it } from 'vitest';

describe('getting up and sitting down', () => {
  it('goes round', () => {
    expect((['stand-up', 'ready', 'sit-down', 'at-computer'] as const).reduce(nextSeat, 'seated')).toBe('seated');
    expect(nextSeat('opening', 'ready')).toBe('standing');
    expect(nextSeat('standing', 'sit-down')).toBe('sitting');
  });

  it('ends at the computer when the room has no picture, or loses it', () => {
    expect(nextSeat('opening', 'failed')).toBe('seated');
    for (const seat of ['opening', 'standing', 'sitting'] as const) expect(nextSeat(seat, 'lost')).toBe('seated');
  });

  it('takes no notice of a second click or a late answer', () => {
    expect(nextSeat('opening', 'stand-up')).toBe('opening');
    expect(nextSeat('sitting', 'sit-down')).toBe('sitting');
    expect(nextSeat('seated', 'ready')).toBe('seated');
  });
});

describe('where a mission begins', () => {
  const player = { isExperiment: false, isCheckpoint: false, cookies: '' };

  it('is on foot for a player', () => {
    expect(startsSeated(player)).toBe(false);
    expect(startsSeated({ ...player, cookies: 'a=1; sr-start=other; xsr-start=seated' })).toBe(false);
  });

  it('is at the computer for tests, saved work and experiments', () => {
    expect(startsSeated({ ...player, cookies: 'a=1; sr-start=seated' })).toBe(true);
    expect(startsSeated({ ...player, isCheckpoint: true })).toBe(true);
    expect(startsSeated({ ...player, isExperiment: true })).toBe(true);
  });
});

describe('the clickable places', () => {
  it('lead out of every spot, never to where the player stands', () => {
    // In front of a unit the way back is a button beside the picture
    for (const spot of SPOTS.filter(({ id }) => !CLOSE_SPOTS.includes(id))) {
      // A unit's own buttons lead nowhere
      const to = tagsFrom(spot)
        .filter((tag) => !tag.control)
        .map((tag) => tag.to);
      expect(to).not.toHaveLength(0);
      if (spot.id !== HOME && spot.id !== 'equipment' && spot.id !== SEAT) expect(to).not.toContain(spot.id);
      for (const id of to) expect(SPOTS.some((s) => s.id === id)).toBe(true);
    }
  });

  it('put the computer in reach from the whole operations room', () => {
    for (const spot of SPOTS.filter((s) => s.room === 'operations')) expect(tagsFrom(spot).some((tag) => tag.to === SEAT)).toBe(true);
  });
});

describe('the way behind the racks', () => {
  it('goes round their end, there and back', () => {
    for (const [from, to] of [
      ['racks', 'racks-rear'],
      ['racks-rear', HOME],
      ['racks-2', 'racks-2-rear'],
      ['racks-2-rear', 'racks'],
    ]) {
      const walk = new Walk();
      walk.go(from, true);
      walk.go(to);
      for (let i = 0; i < 400 && walk.isWalking; i++) {
        const { x, z } = walk.position;
        expect(x > 0.1 && x < 2.65 && z > -0.7 && z < 0.43).toBe(false);
        walk.tick(0.02);
      }
      expect(walk.isWalking).toBe(false);
    }
  });
});
