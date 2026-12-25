import { BatchedMesh, type BufferGeometry, type Material, Matrix4 } from 'three';

const STILL = new Matrix4();
/** Room for cables that get longer, so that most changes need no new buffers */
const SPARE = 1.3;

const vertices = (g: BufferGeometry): number => g.getAttribute('position').count;
const indices = (g: BufferGeometry): number => g.getIndex()?.count ?? 0;

/** All cable parts of one material in one mesh, in which each cable can be replaced alone */
export class Batch {
  readonly mesh: BatchedMesh;
  private readonly slots_ = new Map<string, { instance: number; geometry: number; vertices: number; indices: number }>();
  private readonly owners_ = new Map<number, string>();

  constructor(material: Material, geometries: readonly BufferGeometry[]) {
    const total = (count: (g: BufferGeometry) => number): number => Math.ceil(geometries.reduce((n, g) => n + count(g), 0) * SPARE) + 1024;
    this.mesh = new BatchedMesh(geometries.length + 32, total(vertices), total(indices), material);
    this.mesh.name = `cables ${material.name}`;
    this.mesh.renderOrder = 1; // the batches one after the other, for a pass that draws all things with one material
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.sortObjects = false;
  }

  set(cable: string, geometry: BufferGeometry | undefined): void {
    const old = this.slots_.get(cable);
    const [v, i] = geometry ? [vertices(geometry), indices(geometry)] : [0, 0];
    if (old && geometry && v <= old.vertices && i <= old.indices) {
      this.mesh.setGeometryAt(old.geometry, geometry);

      return;
    }
    if (old) {
      // Takes its instances with it
      this.mesh.deleteGeometry(old.geometry);
      this.slots_.delete(cable);
      this.owners_.delete(old.instance);
    }
    if (!geometry) {
      return;
    }
    if (this.mesh.unusedVertexCount < v || this.mesh.unusedIndexCount < i) {
      this.mesh.optimize();
    }
    if (this.mesh.unusedVertexCount < v || this.mesh.unusedIndexCount < i) {
      const { position } = this.mesh.geometry.attributes;
      this.mesh.setGeometrySize(Math.ceil((position.count + v) * SPARE), Math.ceil(((this.mesh.geometry.getIndex()?.count ?? 0) + i) * SPARE));
    }
    if (this.mesh.instanceCount >= this.mesh.maxInstanceCount) {
      this.mesh.setInstanceCount(this.mesh.maxInstanceCount * 2);
    }
    const id = this.mesh.addGeometry(geometry, v, i);
    const instance = this.mesh.addInstance(id);
    this.mesh.setMatrixAt(instance, STILL);
    this.slots_.set(cable, { instance, geometry: id, vertices: v, indices: i });
    this.owners_.set(instance, cable);
  }

  ownerOf(instance: number | undefined): string | undefined {
    return instance === undefined ? undefined : this.owners_.get(instance);
  }

  /** New size of the whole, after a change; without it the mesh would be culled by its old size */
  measure(): void {
    this.mesh.computeBoundingBox();
    this.mesh.computeBoundingSphere();
  }
}
