import { BatchedMesh, BufferAttribute, BufferGeometry, Mesh, type Object3D } from 'three';

export interface ShapeToThin {
  id: number;
  index: Uint32Array;
  points: Float32Array;
  normals: Float32Array;
  /** How far a surface may move, in the units of the shape */
  error: number;
}
export interface ThinIndex {
  id: number;
  index: Uint32Array;
}
export interface Thinner {
  onmessage: ((e: MessageEvent<ThinIndex>) => void) | null;
  postMessage(shape: ShapeToThin, transfer: Transferable[]): void;
  terminate(): void;
}

/** How far a surface may move, in meters. At 1.5 m, a pixel of a small notebook covers about 2 mm. */
const MOST_MOVED = 0.001;
/** Smaller shapes stay as they are, and so do those that would keep more than this share of their triangles */
const FEWEST = 300;
const WORTH_IT = 0.8;

const startWorker = (): Thinner => new Worker(new URL('./light-shapes.worker.ts', import.meta.url), { type: 'module' }) as unknown as Thinner;

function read(shape: BufferGeometry, name: string): Float32Array {
  const a = shape.getAttribute(name);
  const values = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) values.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);

  return values;
}

/**
 * Draws still things with fewer triangles on slow graphics. The shapes are made one by one in a worker when they are first
 * wanted, and each is used as soon as it is there. They share the points with the whole shapes and cost only an index.
 */
export class LightShapes {
  private readonly thin_ = new Map<BufferGeometry, BufferGeometry>();
  private meshes_: { mesh: Mesh; whole: BufferGeometry }[] | null = null;
  private waiting_: { whole: BufferGeometry; scale: number }[] = [];
  private worker_: Thinner | null = null;
  private isOn_ = false;

  /** `root` has its final shapes, apart from what is below `except`. What replaces a shape later on is left alone. */
  constructor(
    private readonly root_: Object3D,
    private readonly start_: () => Thinner = startWorker,
    private readonly except_?: Object3D
  ) {}

  use(isOn: boolean): void {
    if (isOn === this.isOn_) return;
    this.isOn_ = isOn;
    if (isOn && !this.meshes_) this.begin_();
    for (const { mesh, whole } of this.meshes_ ?? []) this.show_(mesh, whole);
  }

  dispose(): void {
    this.worker_?.terminate();
    this.worker_ = null;
    this.waiting_ = [];
    for (const [whole, thin] of this.thin_) {
      whole.dispose();
      thin.dispose();
    }
  }

  private begin_(): void {
    this.meshes_ = [];
    const scales = new Map<BufferGeometry, number>();
    const left = new Set<Object3D>();
    this.except_?.traverse((o) => left.add(o));
    this.root_.traverse((o) => {
      if (left.has(o) || !(o instanceof Mesh) || Array.isArray(o.material) || !o.material.visible) return;
      // Its parts each have their own place in one index: a shorter index would draw pieces of the wrong parts
      if (o instanceof BatchedMesh) return;
      const whole = o.geometry as BufferGeometry;
      const count = whole.index?.count ?? 0;
      if (count < FEWEST * 3 || count % 3 !== 0 || !whole.getAttribute('normal')) return;
      this.meshes_?.push({ mesh: o, whole });
      scales.set(whole, Math.max(scales.get(whole) ?? 0, o.matrixWorld.getMaxScaleOnAxis()));
    });
    this.waiting_ = [...scales].map(([whole, scale]) => ({ whole, scale })).sort((a, b) => (b.whole.index?.count ?? 0) - (a.whole.index?.count ?? 0));
    if (this.waiting_.length === 0) return;
    this.worker_ = this.start_();
    this.next_(0);
  }

  private next_(id: number): void {
    const job = this.waiting_[id];
    const worker = this.worker_;
    if (!worker) return;
    if (!job?.whole.index) {
      worker.terminate();
      this.worker_ = null;
      return;
    }
    const { whole, scale } = job;
    const index = Uint32Array.from(job.whole.index.array);
    const points = read(whole, 'position');
    const normals = read(whole, 'normal');
    worker.onmessage = ({ data }) => {
      this.keep_(whole, data.index);
      this.next_(id + 1);
    };
    worker.postMessage({ id, index, points, normals, error: MOST_MOVED / (scale || 1) }, [index.buffer, points.buffer, normals.buffer]);
  }

  private keep_(whole: BufferGeometry, index: Uint32Array): void {
    if (index.length === 0 || index.length > (whole.index?.count ?? 0) * WORTH_IT) return;
    const thin = new BufferGeometry();
    for (const [name, attribute] of Object.entries(whole.attributes)) thin.setAttribute(name, attribute);
    thin.setIndex(new BufferAttribute(whole.getAttribute('position').count > 65535 ? index : Uint16Array.from(index), 1));
    thin.boundingBox = whole.boundingBox;
    thin.boundingSphere = whole.boundingSphere;
    this.thin_.set(whole, thin);
    for (const m of this.meshes_ ?? []) if (m.whole === whole) this.show_(m.mesh, whole);
  }

  private show_(mesh: Mesh, whole: BufferGeometry): void {
    const thin = this.thin_.get(whole);
    if (!thin || (mesh.geometry !== whole && mesh.geometry !== thin)) return;
    mesh.geometry = this.isOn_ ? thin : whole;
  }
}
