import { IndoorScene } from '@app/cctv/indoor/indoor-scene';
import { removeWhiteboard } from '@app/cctv/indoor/shell-without';
import { makeUtcClock } from '@app/cctv/indoor/utc-clock';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('the red clock of the operations room', () => {
  let written: string[] = [];

  beforeEach(() => {
    written = [];
    const pen = { canvas: { width: 1, height: 1 }, resetTransform: vi.fn(), fillRect: vi.fn(), scale: vi.fn(), fillText: (s: string) => written.push(s) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the clock of the mission to the second, and moves on with it', () => {
    const clock = makeUtcClock({});
    const room = { furnished_: { clock: { set: vi.fn() }, live: [clock], utcClock: clock }, lastRedraw_: -1, lastSecond_: -1 };
    const at = (ms: number): string[] => {
      written = [];
      IndoorScene.prototype.setStates.call(room as never, {}, ms);
      clock.tick(0.05);

      return written;
    };
    const start = Date.UTC(2026, 0, 5, 8, 14, 7);

    expect(at(start)).toEqual(['08:14:07', 'UTC']);
    expect(at(start + 400)).toEqual([]);
    expect(at(start + 1000)).toEqual(['08:14:08', 'UTC']);
  });
});

describe('the whiteboard in the shelter door', () => {
  const part = (material: string, x: number, y: number, z: number): Mesh => {
    const mesh = new Mesh(new BoxGeometry(0.1, 0.1, 0.02), new MeshStandardMaterial({ name: material }));
    mesh.position.set(x, y, z);

    return mesh;
  };

  it('is left out, and the door around it stays', () => {
    const board = part('PanelWhite', -2.6, 1.5, 1.585);
    const door = part('DoorPaint', -2.6, 1.5, 1.585);
    const unit = part('PanelWhite', -1.2, 1.5, 1.585);
    const shared = board.geometry;

    expect(removeWhiteboard(new Group().add(board, door, unit))).toBe(12);
    expect(board.geometry.index?.count).toBe(0);
    expect(shared.index?.count).toBe(36);
    expect(door.geometry.index?.count).toBe(36);
    expect(unit.geometry.index?.count).toBe(36);
  });
});
