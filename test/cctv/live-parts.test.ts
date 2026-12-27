import { LiveParts } from '@app/cctv/indoor/live-parts';
import { ledMaterial } from '@app/cctv/indoor/materials';
import { type BatchedMesh, BoxGeometry, BufferAttribute, Color, Group, Matrix4, Mesh, MeshStandardMaterial, Raycaster, Vector3, Vector4 } from 'three';
import { describe, expect, it } from 'vitest';

const shape = new BoxGeometry(0.1, 0.1, 0.1);
const everywhere = (): string => 'here';

function row(count: number, material: () => MeshStandardMaterial): { root: Group; meshes: Mesh[] } {
  const root = new Group();
  const meshes = Array.from({ length: count }, (_, i) => {
    const mesh = new Mesh(shape, material());
    mesh.position.x = i;
    root.add(mesh);

    return mesh;
  });
  root.updateMatrixWorld(true);

  return { root, meshes };
}
const batchesOf = (parts: LiveParts): BatchedMesh[] => parts.group.children as BatchedMesh[];

describe('lamps and keys drawn together', () => {
  it('draws lamps with a material each as one, in the color of each', () => {
    const { meshes } = row(5, ledMaterial);
    const lamps = meshes.map((m) => m.material as MeshStandardMaterial);
    const parts = new LiveParts(meshes, everywhere);
    expect(batchesOf(parts)).toHaveLength(1);
    const [batch] = batchesOf(parts);
    const shown = (i: number): number[] => (batch.getColorAt(i, new Vector4()) as Vector4).toArray();
    expect(shown(2)[3]).toBe(0);

    lamps[2].emissive.set('#1dff5a');
    parts.follow();
    const green = new Color('#1dff5a');
    expect(shown(2)[1]).toBeCloseTo(green.g, 3);
    expect(shown(2)[3]).toBe(1);
    expect(shown(3)[3]).toBe(0);

    lamps[2].emissive.set('#000000');
    parts.follow();
    expect(shown(2)[3]).toBe(0);
  });

  it('follows a key that is pressed', () => {
    const plastic = new MeshStandardMaterial({ name: 'Plastic' });
    const { root, meshes } = row(4, () => plastic);
    const parts = new LiveParts(meshes, everywhere);
    meshes[3].position.y = -0.002;
    root.updateMatrixWorld();
    parts.follow();
    const at = new Vector3().setFromMatrixPosition(batchesOf(parts)[0].getMatrixAt(3, new Matrix4()));
    expect(at.x).toBe(3);
    expect(at.y).toBeCloseTo(-0.002, 5);
  });

  it('no longer draws the parts themselves, and a ray still finds them', () => {
    const plastic = new MeshStandardMaterial({ name: 'Plastic' });
    const { root, meshes } = row(4, () => plastic);
    new LiveParts(meshes, everywhere);
    expect(meshes.every((m) => !(m.material as MeshStandardMaterial).visible)).toBe(true);
    const ray = new Raycaster(new Vector3(1, 0, 5), new Vector3(0, 0, -1));
    expect(ray.intersectObject(root)[0]?.object).toBe(meshes[1]);
  });

  it('leaves alone what is clear, mirrored or of a kind with few parts', () => {
    const glass = row(5, () => new MeshStandardMaterial({ transparent: true }));
    const single = row(5, () => new MeshStandardMaterial());
    const mirrored = row(1, () => new MeshStandardMaterial());
    mirrored.meshes[0].scale.x = -1;
    mirrored.root.updateMatrixWorld(true);
    const all = [glass, single, mirrored].flatMap(({ meshes }) => meshes);
    expect(batchesOf(new LiveParts(all, everywhere))).toHaveLength(0);
    expect(all.every((m) => (m.material as MeshStandardMaterial).visible)).toBe(true);
  });

  it('keeps shapes apart whose numbers are stored in different ways, as in the units of Galway', () => {
    const plastic = new MeshStandardMaterial({ name: 'Plastic' });
    const { meshes } = row(12, () => plastic);
    const { count } = shape.getAttribute('normal');
    const short = shape.clone().setAttribute('normal', new BufferAttribute(new Int8Array(count * 3), 3, true));
    const wide = shape.clone().setAttribute('normal', new BufferAttribute(new Int16Array(count * 3), 3, true));
    for (const mesh of meshes.slice(4, 8)) mesh.geometry = short;
    for (const mesh of meshes.slice(8)) mesh.geometry = wide;
    const kinds = batchesOf(new LiveParts(meshes, everywhere)).map((b) => b.geometry.getAttribute('normal').array.constructor);
    expect(kinds).toEqual([Float32Array, Int8Array, Int16Array]);
  });

  it('keeps the rooms apart, so that the one out of view costs nothing', () => {
    const plastic = new MeshStandardMaterial({ name: 'Plastic' });
    const { meshes } = row(8, () => plastic);
    expect(batchesOf(new LiveParts(meshes, (at) => (at.x < 4 ? 'a' : 'b')))).toHaveLength(2);
  });
});
