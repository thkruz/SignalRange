import { type BufferGeometry, Group, type Intersection, type Material, Mesh, MeshBasicMaterial, type Raycaster } from 'three';
import { Batch } from './cable-batch';
import { type FlagText, flagShape } from './cable-flags';
import { cableShapes, strapGeometry, tieGeometry } from './cable-shapes';
import { type Around, type DrawnPlan, hanging } from './natural';
import type { CablePlan, RoutedRun } from './route-cables';
import { finish, type Steps } from './steps';

/** The shapes of one cable by material */
type Built = ReadonlyMap<string, BufferGeometry>;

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
  /** How each cable of the router hangs, for as long as the router keeps it as it is */
  private readonly hung_ = new WeakMap<RoutedRun, RoutedRun>();
  private hasStraps_ = false;
  private lit_: { cable: string; meshes: Group } | undefined;

  /** `materials` are the shared ones of the rooms, by name; `flagText` draws the writing on the paper flags */
  constructor(
    private readonly materials_: Readonly<Record<string, Material>>,
    private readonly flagText_?: FlagText,
    /** Work on the shape of a cable after it is built, such as more pieces in its bends */
    private readonly smooth_: (g: BufferGeometry) => BufferGeometry = (g) => g
  ) {
    this.group.name = 'cables';
  }

  /**
   * Draws a plan. Cables that are the same object as last time are left alone. Returns the ids that were built.
   * With the station `around` them the cables hang as real ones do. While a part is dragged that takes too long: without it
   * those that moved are drawn as the router laid them, and the others stay.
   */
  update(routed: CablePlan, around?: Around): readonly string[] {
    return around ? finish(this.settling(routed, around)) : this.show_({ ...routed, cables: routed.cables.map((c) => this.hung_.get(c) ?? c) });
  }

  /** Lets the cables hang and draws them, in small steps. The picture changes in the last one. */
  *settling(routed: CablePlan, around: Around): Steps<readonly string[]> {
    const plan = yield* hanging(routed, around);
    const built = new Map<string, Built>();
    const cables: RoutedRun[] = [];
    for (const c of plan.cables) {
      const old = this.drawn_.get(c.id);
      const isSame = old && JSON.stringify(old) === JSON.stringify(c);
      cables.push(isSame ? old : c);
      if (!isSame) {
        yield;
        built.set(c.id, this.build_(c));
      }
    }
    for (const [i, c] of cables.entries()) {
      this.hung_.set(routed.cables[i], c);
    }

    return this.show_({ ...plan, cables }, built);
  }

  private build_(cable: RoutedRun): Built {
    return new Map([...cableShapes(cable)].map(([name, s]) => [name, this.smooth_(s.geometry())]));
  }

  private show_(plan: CablePlan & Partial<DrawnPlan>, ready?: ReadonlyMap<string, Built>): readonly string[] {
    const wanted = new Map(plan.cables.map((c) => [c.id, c]));
    const gone = [...this.drawn_.keys()].filter((id) => !wanted.has(id));
    const anew = plan.cables.filter((c) => this.drawn_.get(c.id) !== c);
    if (gone.length + anew.length === 0) {
      return [];
    }
    const built = ready ?? new Map(anew.map((c) => [c.id, this.build_(c)]));
    for (const name of new Set([...built.values()].flatMap((m) => [...m.keys()]))) {
      if (this.batches_.has(name)) {
        continue;
      }
      const batch = new Batch(
        this.material_(name),
        [...built.values()].flatMap((m) => m.get(name) ?? [])
      );
      this.batches_.set(name, batch);
      this.group.add(batch.mesh);
    }
    for (const [name, batch] of this.batches_) {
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
    for (const c of anew) {
      this.drawn_.set(c.id, c);
    }
    for (const id of [...gone, ...built.keys()]) {
      this.drawFlag_(id, wanted.get(id));
    }
    this.drawTies_(plan);
    if (this.lit_ && (built.has(this.lit_.cable) || gone.includes(this.lit_.cable))) {
      this.highlight(this.lit_.cable);
    }

    return [...built.keys()];
  }

  /** The cable a ray meets first */
  pick(ray: Raycaster): { cable: string; hit: Intersection } | undefined {
    const hits = [...this.batches_.values()].flatMap((b) => ray.intersectObject(b.mesh, false).flatMap((hit) => ({ cable: b.ownerOf(hit.batchId), hit })));
    const [first] = hits.sort((a, b) => a.hit.distance - b.hit.distance);

    return first?.cable ? { cable: first.cable, hit: first.hit } : undefined;
  }

  highlight(cable: string | undefined): void {
    if (this.lit_) {
      this.group.remove(this.lit_.meshes);
      for (const m of this.lit_.meshes.children) {
        (m as Mesh).geometry.dispose();
      }
      this.lit_ = undefined;
    }
    const run = cable === undefined ? undefined : this.drawn_.get(cable);
    if (!run) {
      return;
    }
    const meshes = new Group();
    for (const s of cableShapes(run).values()) {
      meshes.add(new Mesh(this.smooth_(s.geometry()), this.glow_));
    }
    this.group.add(meshes);
    this.lit_ = { cable: run.id, meshes };
  }

  dispose(): void {
    this.highlight(undefined);
    for (const b of this.batches_.values()) {
      b.mesh.dispose();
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

  private drawTies_(plan: CablePlan | DrawnPlan): void {
    const straps = 'straps' in plan ? plan.straps : undefined;
    // The bundles stay strapped while a part is dragged
    if (!straps && this.hasStraps_) {
      return;
    }
    this.hasStraps_ = straps !== undefined;
    const geometry = straps ? strapGeometry(straps) : tieGeometry(plan.ties);
    this.ties_?.geometry.dispose();
    if (this.ties_) {
      this.group.remove(this.ties_);
    }
    this.ties_ = geometry ? new Mesh(geometry, this.material_('Plastic')) : undefined;
    if (!this.ties_) {
      return;
    }
    this.ties_.name = 'cable ties';
    this.ties_.castShadow = this.ties_.receiveShadow = true;
    this.group.add(this.ties_);
  }
}
