import { reshapeShell } from '@app/cctv/indoor/reshape-shell';
import { moveWall, setOpenings } from '@app/site3d/layout/room-shape';
import { bender } from '@app/site3d/layout/shell-bend';
import type { SiteLayout } from '@app/site3d/layout/site-layout';
import vt01File from '@app/site3d/layout/vt-01.json';
import { Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';

const catalog = catalogFile as never;
const vt = vt01File as unknown as SiteLayout;
const box = (w: number, h: number, d: number, x: number, y: number, z: number): Mesh => {
  const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial());
  mesh.position.set(x, y, z);

  return mesh;
};
const sizeOf = (mesh: Mesh): { min: Vector3; max: Vector3 } => new Box3().setFromObject(mesh, true);

describe('reshapeShell', () => {
  it('leaves a room of the modeled size alone', () => {
    if (!vt.shape) throw new Error('shape');
    expect(bender(vt.shape, 'equipment')).toBeNull();
    expect(bender(vt.shape, 'operations')).toBeNull();
  });

  it('takes the wall along, stretches the floor and keeps small things whole', () => {
    const done = moveWall(vt, catalog, 'equipment', 'south', 2.2);
    if (!done.ok || !done.layout.shape) throw new Error('wall');
    const bend = bender(done.layout.shape, 'equipment');
    if (!bend) throw new Error('bend');
    const [wall, floor, switchPlate, north] = [
      box(7.8, 2.75, 0.1, 0, 1.375, 1.65),
      box(7.8, 0.1, 3.2, 0, -0.05, 0),
      box(0.08, 0.12, 0.02, 1, 1.2, 1.59),
      box(7.8, 2.75, 0.1, 0, 1.375, -1.65),
    ];
    const room = new Group().add(wall, floor, switchPlate, north);
    room.updateMatrixWorld(true);
    reshapeShell(room, bend);
    room.updateMatrixWorld(true);
    expect(sizeOf(wall).min.z).toBeCloseTo(2.2, 3);
    expect(sizeOf(floor).max.z).toBeCloseTo(2.2, 3);
    expect(sizeOf(floor).min.z).toBeCloseTo(-1.6, 3);
    expect(sizeOf(north).max.z).toBeCloseTo(-1.6, 3);
    const plate = sizeOf(switchPlate);
    expect(plate.max.z - plate.min.z).toBeCloseTo(0.02, 4);
    expect(plate.max.z).toBeCloseTo(2.2, 2);
  });

  it('moves the frame of the window with its opening', () => {
    const done = setOpenings(vt, { head: 2.35 });
    if (!done.ok || !done.layout.shape) throw new Error('window');
    const bend = bender(done.layout.shape, 'operations');
    if (!bend) throw new Error('bend');
    const top = box(0.06, 0.06, 0.06, -7.3, 2.18, 1.7);
    const room = new Group().add(top);
    reshapeShell(room, bend);
    room.updateMatrixWorld(true);
    expect(sizeOf(top).min.y).toBeCloseTo(2.35, 1);
  });
});
