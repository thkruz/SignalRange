import { BackSide, BoxGeometry, DoubleSide, FrontSide, Group, Mesh, MeshBasicMaterial, Raycaster, TorusKnotGeometry, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { firstMet, isMet } from '../../src/site3d/cables/blocker';

describe('what hides a cable', () => {
  it('answers as three does, for rays at turned, stretched and mirrored meshes', () => {
    let seed = 9;
    const random = (): number => {
      seed = (seed * 48271) % 2147483647;

      return seed / 2147483647;
    };
    const meshes = [FrontSide, BackSide, DoubleSide].flatMap((side) =>
      [new TorusKnotGeometry(1, 0.2, 96, 8), new BoxGeometry(1, 2, 0.5)].map((g) => {
        const mesh = new Mesh(g, new MeshBasicMaterial({ side }));
        mesh.position.set(0.3, -0.2, 0.1);
        mesh.rotation.set(0.4, 1.1, -0.3);
        mesh.scale.set(side === BackSide ? -1.2 : 1.2, 0.8, 1.5);
        mesh.updateMatrixWorld();

        return mesh;
      })
    );
    const spread = (size: number): Vector3 => new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(size);
    const all = new Group();
    all.add(...meshes);
    let met = 0;
    for (let i = 0; i < 1500; i++) {
      const mesh = meshes[i % meshes.length];
      const from = spread(8);
      const ray = new Raycaster(from, spread(2).sub(from).normalize(), 0, random() * 9);
      const expected = ray.intersectObject(mesh, false).length > 0;
      expect(isMet(ray, mesh), `ray ${i}`).toBe(expected);
      const first = ray.intersectObject(all, true)[0]?.distance;
      if (first === undefined) expect(firstMet(ray, all), `ray ${i}`).toBeUndefined();
      else expect(firstMet(ray, all), `ray ${i}`).toBeCloseTo(first, 6);
      met += expected ? 1 : 0;
    }
    expect(met).toBeGreaterThan(100);
  });
});
