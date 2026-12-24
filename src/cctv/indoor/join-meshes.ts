import { BufferAttribute, BufferGeometry, Matrix3, type Matrix4, Mesh, type MeshStandardMaterial, Vector3 } from 'three';
import type { Pace } from './prepare';

/** Meshes with the same material and the same treatment, in the coordinates of the rooms */
interface Batch {
  material: MeshStandardMaterial;
  castShadow: boolean;
  receiveShadow: boolean;
  isOverlay: boolean;
  renderOrder: number;
  meshes: Mesh[];
}

const read = (g: BufferGeometry, name: string): BufferAttribute | undefined => g.getAttribute(name) as BufferAttribute | undefined;

/** One geometry from many, every one moved to where its mesh stands. A mirrored mesh gets its triangles turned round. */
export function joinGeometries(parts: readonly { geometry: BufferGeometry; matrix: Matrix4 }[], hasLightMap = false, hasColors = false): BufferGeometry {
  const vertices = parts.reduce((n, { geometry }) => n + geometry.getAttribute('position').count, 0);
  const corners = parts.reduce((n, { geometry }) => n + (geometry.index?.count ?? geometry.getAttribute('position').count), 0);
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const uv1 = hasLightMap ? new Float32Array(vertices * 2) : null;
  // White leaves the color of the material as it is, for meshes that bring no colors of their own
  const color = hasColors ? new Float32Array(vertices * 3).fill(1) : null;
  const index = new Uint32Array(corners);
  const v = new Vector3();
  const turn = new Matrix3();
  let first = 0;
  let corner = 0;
  for (const { geometry, matrix } of parts) {
    const [p, n, t, l] = ['position', 'normal', 'uv', 'uv1'].map((name) => read(geometry, name));
    const c = read(geometry, 'color');
    if (!p || !n) throw new Error('a model has a mesh without positions or normals');
    turn.getNormalMatrix(matrix);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i)
        .applyMatrix4(matrix)
        .toArray(position, (first + i) * 3);
      v.fromBufferAttribute(n, i)
        .applyMatrix3(turn)
        .normalize()
        .toArray(normal, (first + i) * 3);
      if (t) uv.set([t.getX(i), t.getY(i)], (first + i) * 2);
      if (l && uv1) uv1.set([l.getX(i), l.getY(i)], (first + i) * 2);
      if (c && color) color.set([c.getX(i), c.getY(i), c.getZ(i)], (first + i) * 3);
    }
    const order = matrix.determinant() < 0 ? [0, 2, 1] : [0, 1, 2];
    const count = geometry.index?.count ?? p.count;
    for (let i = 0; i < count; i += 3) {
      for (const k of order) index[corner++] = first + (geometry.index ? geometry.index.getX(i + k) : i + k);
    }
    first += p.count;
  }
  const joined = new BufferGeometry();
  joined.setAttribute('position', new BufferAttribute(position, 3));
  joined.setAttribute('normal', new BufferAttribute(normal, 3));
  joined.setAttribute('uv', new BufferAttribute(uv, 2));
  if (uv1) joined.setAttribute('uv1', new BufferAttribute(uv1, 2));
  if (color) joined.setAttribute('color', new BufferAttribute(color, 3));
  joined.setIndex(new BufferAttribute(index, 1));

  return joined;
}

/** A furnished room has thousands of parts; drawn one by one they would cost more than everything else together */
export async function joinMeshes(meshes: readonly Mesh[], roomOf: (at: Vector3) => string, pace: Pace): Promise<Mesh[]> {
  const batches = new Map<string, Batch>();
  const at = new Vector3();
  for (const mesh of meshes) {
    const material = mesh.material as MeshStandardMaterial;
    const { castShadow, receiveShadow, renderOrder } = mesh;
    const isOverlay = mesh.userData.isOverlay === true;
    mesh.geometry.computeBoundingSphere();
    at.copy(mesh.geometry.boundingSphere?.center ?? at).applyMatrix4(mesh.matrixWorld);
    const key = [material.uuid, roomOf(at), castShadow, receiveShadow, isOverlay, renderOrder].join();
    const batch = batches.get(key) ?? { material, castShadow, receiveShadow, isOverlay, renderOrder, meshes: [] };
    batch.meshes.push(mesh);
    batches.set(key, batch);
  }

  const all: Mesh[] = [];
  for (const { material, castShadow, receiveShadow, isOverlay, renderOrder, meshes: group } of batches.values()) {
    await pace.rest();
    const joined = new Mesh(
      joinGeometries(
        group.map(({ geometry, matrixWorld }) => ({ geometry, matrix: matrixWorld })),
        material.lightMap !== null,
        material.vertexColors
      ),
      material
    );
    joined.matrixAutoUpdate = false;
    all.push(Object.assign(joined, { castShadow, receiveShadow, renderOrder, userData: { isOverlay } }));
  }

  return all;
}
