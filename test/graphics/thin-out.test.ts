import { ThinOut, thinned } from '@app/graphics/thin-out';
import { InstancedMesh, Matrix4, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';

const triangles = (mesh: InstancedMesh): number => (mesh.geometry.getIndex()?.count ?? 0) / 3;

describe('ThinOut', () => {
  beforeAll(() => ThinOut.ready);

  it('gives plants fewer triangles the farther away the eye is, and more again up close', () => {
    const shape = new SphereGeometry(0.2, 64, 32);
    const whole = (shape.getIndex()?.count ?? 0) / 3;
    const mesh = new InstancedMesh(shape, new MeshBasicMaterial(), 2);
    mesh.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, 0));
    mesh.setMatrixAt(1, new Matrix4().makeTranslation(2, 0, 0));
    const plants = new ThinOut();
    plants.add(mesh, 'plant');
    const seen = [1, 8, 40].map((x) => {
      plants.look(new Vector3(x, 0, 0));

      return triangles(mesh) / whole;
    });
    expect(seen[0]).toBeGreaterThan(0.25);
    expect(seen[0]).toBeLessThan(0.36);
    expect(seen[1]).toBeLessThan(0.21);
    expect(seen[2]).toBeLessThan(0.11);
    plants.look(new Vector3(1, 0, 0));
    expect(triangles(mesh) / whole).toBe(seen[0]);
    plants.reach = 0.4;
    plants.look(new Vector3(4, 0, 0));
    expect(triangles(mesh) / whole).toBe(seen[1]);
    // All levels use the points of the first shape
    expect(mesh.geometry.getAttribute('position')).toBe(shape.getAttribute('position'));
  });

  it('draws solid things whole up close', () => {
    const shape = new SphereGeometry(0.2, 64, 32);
    const mesh = new InstancedMesh(shape, new MeshBasicMaterial(), 1);
    mesh.setMatrixAt(0, new Matrix4());
    const stones = new ThinOut();
    stones.add(mesh, 'solid');
    stones.look(new Vector3(1, 0, 0));
    expect(mesh.geometry).toBe(shape);
    stones.look(new Vector3(20, 0, 0));
    expect(mesh.geometry).not.toBe(shape);
    // An empty spot in the list would draw nothing at all
    expect(triangles(mesh)).toBeGreaterThan(90);
  });

  it('leaves small shapes as they are', () => {
    const small = new SphereGeometry(0.2, 8, 6);
    expect(thinned(small, 0.1)).toBe(small);
  });
});
