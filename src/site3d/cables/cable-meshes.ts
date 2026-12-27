import { type BufferGeometry, Group, type Intersection, type Material, Mesh, MeshBasicMaterial, type Raycaster } from 'three';
import { Batch } from './cable-batch';
import { type FlagText, flagShape } from './cable-flags';
import { cableShapes } from './cable-shapes';
import { type Drawing, HungCables } from './hung-cables';
import type { Around } from './natural';
import type { CablePlan, RoutedRun } from './route-cables';
import { type Buffers, geometryOf } from './shapes';
import { finish } from './steps';

/** A material that a batch shares with an ordinary mesh gets its program looked up anew at each change between them, every frame */
function forBatch(shared: Material): Material {
  const own = shared.clone();
  // clone() leaves these behind
  own.onBeforeCompile = shared.onBeforeCompile;
  own.customProgramCacheKey = shared.customProgramCacheKey;

  return own;
}

/** The cables of a station as meshes: one per material, whatever the number of cables */
export class CableMeshes {
  readonly group = new Group();
  private readonly batches_ = new Map<string, Batch>();
  private readonly drawn_ = new Map<string, RoutedRun>();
  private readonly flags_ = new Map<string, Mesh>();
  private readonly glow_ = new MeshBasicMaterial({
    color: '#ffb340',
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private ties_: Mesh | undefined;
  private readonly shapes_: HungCables;
  private lit_: { cables: readonly string[]; meshes: Group } | undefined;

  /** `materials` are the shared ones of the rooms, by name; `flagText` draws the writing on the paper flags */
  constructor(
    private readonly materials_: Readonly<Record<string, Material>>,
    private readonly flagText_?: FlagText,
    /** Work on the shape of a cable after it is built, such as more pieces in its bends */
    private readonly smooth_: (g: BufferGeometry) => BufferGeometry = (g) => g
  ) {
    this.shapes_ = new HungCables(smooth_);
    this.group.name = 'cables';
  }

  /**
   * Draws a plan. Cables that are the same object as last time are left alone. Returns the ids that were built.
   * With the station `around` them the cables hang as real ones do. While a part is dragged that takes too long: without it
   * those that moved are drawn as the router laid them, and the others stay.
   */
  update(routed: CablePlan, around?: Around): readonly string[] {
    return this.show(around ? finish(this.shapes_.settling(routed, around)) : this.shapes_.asLaid(routed));
  }

  /** Puts shapes that are ready into the picture. Returns the ids of the cables that changed. */
  show({ cables, built: ready, straps }: Drawing): readonly string[] {
    const wanted = new Map(cables.map((c) => [c.id, c]));
    const gone = [...this.drawn_.keys()].filter((id) => !wanted.has(id));
    const built = new Map([...ready].map(([id, m]) => [id, new Map([...m].map(([name, b]) => [name, geometryOf(b)]))]));
    for (const name of new Set([...built.values()].flatMap((m) => [...m.keys()]))) {
      if (this.batches_.has(name)) {
        continue;
      }
      const batch = new Batch(
        forBatch(this.material_(name)),
        [...built.values()].flatMap((m) => m.get(name) ?? [])
      );
      this.batches_.set(name, batch);
      this.group.add(batch.mesh);
    }
    for (const [name, batch] of gone.length + built.size > 0 ? this.batches_ : []) {
      for (const id of gone) {
        batch.set(id, undefined);
      }
      for (const [id, m] of built) {
        batch.set(id, m.get(name));
      }
      batch.measure();
    }
    for (const m of built.values()) {
      for (const g of m.values()) {
        g.dispose();
      }
    }
    for (const id of gone) {
      this.drawn_.delete(id);
    }
    for (const c of cables) {
      this.drawn_.set(c.id, c);
    }
    for (const id of [...gone, ...built.keys()]) {
      this.drawFlag_(id, wanted.get(id));
    }
    if (straps !== undefined) {
      this.drawStraps_(straps);
    }
    if (this.lit_ && this.lit_.cables.some((id) => built.has(id) || gone.includes(id))) {
      this.highlight(...this.lit_.cables);
    }

    return [...built.keys()];
  }

  /** The cable a ray meets first */
  pick(ray: Raycaster): { cable: string; hit: Intersection } | undefined {
    const hits = [...this.batches_.values()].flatMap((b) => ray.intersectObject(b.mesh, false).flatMap((hit) => ({ cable: b.ownerOf(hit.batchId), hit })));
    const [first] = hits.sort((a, b) => a.hit.distance - b.hit.distance);

    return first?.cable ? { cable: first.cable, hit: first.hit } : undefined;
  }

  highlight(...cables: readonly (string | undefined)[]): void {
    if (this.lit_) {
      this.group.remove(this.lit_.meshes);
      for (const m of this.lit_.meshes.children) {
        (m as Mesh).geometry.dispose();
      }
      this.lit_ = undefined;
    }
    const runs = cables.flatMap((id) => (id === undefined ? [] : (this.drawn_.get(id) ?? [])));
    if (runs.length === 0) {
      return;
    }
    const meshes = new Group();
    for (const s of runs.flatMap((run) => [...cableShapes(run).values()])) {
      meshes.add(new Mesh(this.smooth_(s.geometry()), this.glow_));
    }
    this.group.add(meshes);
    this.lit_ = { cables: runs.map(({ id }) => id), meshes };
  }

  dispose(): void {
    this.highlight(undefined);
    for (const b of this.batches_.values()) {
      b.mesh.dispose();
      (b.mesh.material as Material).dispose();
    }
    for (const id of [...this.flags_.keys()]) {
      this.drawFlag_(id, undefined);
    }
    this.ties_?.geometry.dispose();
    this.glow_.dispose();
    this.batches_.clear();
    this.drawn_.clear();
    this.group.clear();
  }

  private material_(name: string): Material {
    const material = this.materials_[name];
    if (!material) {
      throw new Error(`No material ${name} for the cables`);
    }

    return material;
  }

  private drawFlag_(id: string, run: RoutedRun | undefined): void {
    const old = this.flags_.get(id);
    if (old) {
      this.group.remove(old);
      old.geometry.dispose();
      this.flags_.delete(id);
    }
    if (!run?.flag || !this.flagText_) {
      return;
    }
    const mesh = new Mesh(flagShape(run.flag, this.flagText_).geometry(), this.flagText_.material);
    mesh.name = `flag ${id}`;
    this.flags_.set(id, mesh);
    this.group.add(mesh);
  }

  private drawStraps_(shape: Buffers | null): void {
    this.ties_?.geometry.dispose();
    if (this.ties_) {
      this.group.remove(this.ties_);
    }
    this.ties_ = shape ? new Mesh(geometryOf(shape), this.material_('Plastic')) : undefined;
    if (!this.ties_) {
      return;
    }
    this.ties_.name = 'cable ties';
    this.ties_.castShadow = this.ties_.receiveShadow = true;
    this.group.add(this.ties_);
  }
}
