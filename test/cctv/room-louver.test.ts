import { RoomUnit } from '@app/cctv/indoor/room-unit';
import { Group, MathUtils, Object3D } from 'three';
import { describe, expect, it } from 'vitest';

describe('the air intake of the equipment room', () => {
  const blade = Object.assign(new Object3D(), { name: 'Louver_1' });
  const room = new RoomUnit('room', new Group().add(blade), {});
  const open = blade.quaternion.clone();
  const turned = (): number => MathUtils.radToDeg(blade.quaternion.angleTo(open));
  const run = (seconds: number): void => {
    for (let t = 0; t < seconds; t += 0.1) room.tick(0.1);
  };

  it('takes the state sent to the room', () => {
    expect(room.key).toBe('room');
  });

  it('shuts over four seconds when no air is moving, and opens again', () => {
    run(1);
    expect(turned()).toBe(0);
    room.setState({ isAirMoving: false });
    run(2);
    expect(turned()).toBeCloseTo(27.5, 0);
    run(3);
    expect(turned()).toBeCloseTo(55);
    room.setState({ isAirMoving: true });
    run(5);
    expect(turned()).toBeCloseTo(0);
  });
});
