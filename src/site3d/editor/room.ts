/**
 * @file room - The rooms of a station drawn from its layout, one object per part so that each can be moved
 * @description Lamps, reflections and surfaces are the game's own (IndoorScene). The game joins what stands still into a
 * few meshes; the editor cannot, so it draws every part for itself.
 */

import { type Furnished, UNBAKED } from '@app/cctv/indoor/furnish';
import { IndoorScene } from '@app/cctv/indoor/indoor-scene';
import { type BakedUniforms, bakedMaterial, createMaterials, type Materials, roomMaterial, roomUniforms } from '@app/cctv/indoor/materials';
import { reshapeShell } from '@app/cctv/indoor/reshape-shell';
import { RoomFiles } from '@app/cctv/indoor/room-files';
import { RoomUnit } from '@app/cctv/indoor/room-unit';
import { WallClock } from '@app/cctv/indoor/wall-clock';
import { isMesh, loadModel } from '@app/cctv/scene/load-model';
import { PRESETS } from '@app/graphics/graphics-settings';
import type { StationSite } from '@app/site3d/sites';
import { getAssetUrl } from '@app/utils/asset-url';
import {
  ACESFilmicToneMapping,
  Box3,
  Box3Helper,
  BoxGeometry,
  Color,
  DoubleSide,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  PCFShadowMap,
  PointLight,
  Raycaster,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { cableClient } from '../cables/cable-client';
import { createFlagText } from '../cables/cable-flags';
import { CableMeshes } from '../cables/cable-meshes';
import type { LayKind } from '../cables/cable-work';
import { placementOf } from '../cables/placement';
import type { CableChoices, CablePlan } from '../cables/route-cables';
import type { Effects } from '../faults/effects';
import { bender, shellOf } from '../layout/shell-bend';
import type { PartKey, PartsCatalog, PortRef, SiteLayout, Vec3 } from '../layout/site-layout';
import { RACK_UNIT } from '../layout/transform';
import { OrbitView } from './orbit';

export type MarkColor = 'free' | 'swap' | 'refused' | 'select' | 'stale';
const COLORS: Readonly<Record<MarkColor, string>> = { free: '#2fd465', swap: '#3b9cff', refused: '#ff3b30', select: '#ffb340', stale: '#c86bff' };
const NOON = { daylight: [1, 1, 1] as [number, number, number], beam: [0, 0, 0] as [number, number, number], lamps: 1 };

const once = <T>(make: (id: string) => Promise<T>): ((id: string) => Promise<T>) => {
  const made = new Map<string, Promise<T>>();

  return (id) => {
    const known = made.get(id) ?? make(id);
    made.set(id, known);

    return known;
  };
};

interface Drawn {
  readonly object: Object3D;
  /** Model and finish: another one needs another object */
  kind: string;
}

interface Port {
  readonly ref: PortRef;
  readonly at: Vec3;
}

/** Longest wait of the picture for the cables of a move, ms */
const CATCH_UP_MS = 50;

/** The model of a shell, and the shape it is bent to where it does not fit as it was made */
const shellKind = ({ shape }: SiteLayout, room: string, shell: string): string => (shape && bender(shape, room) ? `${shell} ${JSON.stringify(shellOf(shape, room))}` : shell);

/** What draws the rooms and what stands in them */
export type RoomStage = Pick<IndoorScene, 'scene' | 'camera' | 'hangLamps' | 'redrawShadows' | 'setEffects' | 'resize' | 'draw' | 'dispose'>;

type Lights = Pick<Effects, 'dark' | 'noPicture'>;

export class EditorRoom {
  readonly view: OrbitView;
  plan: CablePlan | undefined;
  placement!: ReturnType<typeof placementOf>;
  private layout_!: SiteLayout;
  private readonly drawn_ = new Map<PartKey, Drawn>();
  private readonly marks_ = new Group();
  private readonly slotMarks_ = new Group();
  private readonly portMarks_ = new Group();
  private readonly laid_ = cableClient.room();
  /** When a part was moved whose cables are not laid yet, or 0 */
  private movedAt_ = 0;
  private readonly cables_: CableMeshes;
  private readonly box_ = new BoxGeometry(1, 1, 1);
  private readonly ball_ = new SphereGeometry(0.007, 8, 6);
  private readonly fills_ = new Map<string, MeshBasicMaterial>();
  private areDoorsShown_ = true;
  /** The rooms without their light pictures: the lamps alone, with the shadows of the parts where they stand now */
  private isPreview_ = false;
  private readonly glows_ = new Group();
  /** What the units show with the faults of the open variant */
  private faults_: Lights = { dark: new Set(), noPicture: new Set() };

  protected constructor(
    private readonly renderer_: WebGLRenderer,
    private readonly rooms_: RoomStage,
    private readonly furnished_: Furnished,
    private readonly make_: (model: string, isUnbaked: boolean, part: PartKey) => Promise<Object3D>,
    /** Models that have a file here */
    readonly models: ReadonlySet<string>,
    /** Models that have a light picture of their own */
    private readonly baked_: ReadonlySet<string>,
    private readonly catalog_: PartsCatalog,
    private readonly choices_: CableChoices,
    private readonly reloadLight_: () => Promise<void>,
    uniforms: BakedUniforms
  ) {
    const flags = createFlagText();
    roomMaterial(flags.material as MeshStandardMaterial, uniforms, true);
    this.cables_ = new CableMeshes(furnished_.materials, flags);
    rooms_.scene.add(this.cables_.group, this.marks_, this.slotMarks_, this.portMarks_, this.glows_);
    furnished_.overlays.push(this.marks_, this.slotMarks_, this.portMarks_);
    this.view = new OrbitView(rooms_.camera);
  }

  static async create(canvas: HTMLCanvasElement, site: StationSite, catalog: PartsCatalog, choices: CableChoices): Promise<EditorRoom> {
    // The first bake of a copied station gives it a folder of its own
    const open = (): Promise<RoomFiles> => RoomFiles.open(getAssetUrl(`/${site.assets}`), site);
    let files = await open();
    const { plan } = files;
    const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.setPixelRatio(1);
    const uniforms = roomUniforms();
    files.useBake(uniforms);
    const materials = await createMaterials(files.url, plan.textures, plan.surfaces, uniforms, renderer.capabilities.getMaxAnisotropy());

    const model = once(async (id) => {
      const isProp = !plan.models.includes(id);
      const loaded = await loadModel(files.url(`${isProp ? 'props' : 'models'}/${id}.glb`));
      if (isProp) {
        loaded.traverse((o) => {
          if (!isMesh(o)) return;
          o.castShadow = o.receiveShadow = true;
          const m = o.material as MeshStandardMaterial;
          if (m.transparent && !/glass/iu.test(m.name)) Object.assign(m, { transparent: false, alphaTest: 0.45, side: DoubleSide });
          roomMaterial(m, uniforms);
        });
      }

      return loaded;
    });
    const dress = async (id: string): Promise<Materials> => {
      const own = { ...materials };
      const light = await files.light(id);
      if (light) for (const [name, m] of Object.entries(materials)) if (!UNBAKED.has(name)) own[name] = bakedMaterial(m, uniforms, light, m.metalness > 0 || !m.map);
      const print = await files.print(id, uniforms);
      if (print) own.Print = print;

      return own;
    };
    let wardrobe = once(dress);
    const reloadLight = async (): Promise<void> => {
      files = await open();
      files.useBake(uniforms);
      wardrobe = once(dress);
    };
    const make = async (id: string, isUnbaked: boolean): Promise<Object3D> => {
      const source = await model(id);
      if (!plan.models.includes(id)) return source.clone(true);
      const own = await wardrobe(id);
      // Without its light picture: the lamps of the scene alone, with its own print
      const unit = new RoomUnit(id, source.clone(true), isUnbaked ? { ...materials, ...(own.Print ? { Print: own.Print } : {}) } : own);
      if (plan.states[id]) unit.setState(plan.states[id]);
      unit.userData.state = plan.states[id];
      unit.tick(0);
      unit.redraw();

      return unit;
    };

    const furnished: Furnished = { object: new Group(), live: [], clock: new WallClock(), materials, overlays: [] };
    const rooms = IndoorScene.around(renderer, furnished, uniforms);
    rooms.setLight(NOON, new Vector3(0, 1, 0), 0);

    const models = new Set([...plan.models, ...(plan.library ?? [])]);
    const baked = new Set([...models].filter((id) => plan.surfaces.includes(`${id}-light`)));

    return new EditorRoom(renderer, rooms, furnished, make, models, baked, catalog, choices, reloadLight, uniforms);
  }

  /** The cables of a moved part are on their way. A picture without them would only hold them up, so it waits a moment. */
  get isCatchingUp(): boolean {
    return this.movedAt_ > 0 && performance.now() - this.movedAt_ < CATCH_UP_MS;
  }

  get layout(): SiteLayout {
    return this.layout_;
  }

  /** Draws a layout. Only the cables that it touches are laid again, as in a drag; `settle` lays all of them. */
  async show(layout: SiteLayout, moved: ReadonlySet<PartKey> = new Set()): Promise<void> {
    const placement = placementOf(layout, this.catalog_);
    const wanted = new Map<PartKey, string>();
    for (const room of layout.rooms) wanted.set(`shell ${room.id}`, shellKind(layout, room.id, room.shell));
    for (const rack of layout.racks) {
      wanted.set(rack.id, (rack.width ?? 0) > 0.65 ? 'rack-wide' : 'rack');
      for (const u of rack.units) wanted.set(u.part, u.model);
    }
    for (const item of layout.items) wanted.set(item.part, item.model);
    for (const [part, model] of wanted) if ((moved.has(part) || this.isPreview_) && this.baked_.has(model)) wanted.set(part, `${model} unbaked`);
    // New objects are made before anything changes, so the picture never shows half of an edit
    const fresh = await Promise.all(
      [...wanted]
        .filter(([part, model]) => this.drawn_.get(part)?.kind !== model)
        .map(async ([part, kind]) => {
          const [model, finish] = kind.split(' ');
          const object = await this.make_(model, finish === 'unbaked', part);
          const bend = part.startsWith('shell ') ? bender(layout.shape, part.slice('shell '.length)) : null;
          if (bend) reshapeShell(object, bend);

          return { part, model: kind, object };
        })
    );
    this.layout_ = layout;
    this.placement = placement;
    if (layout.shape) this.rooms_.hangLamps(layout.shape);
    const root = this.furnished_.object;
    for (const [part, { object }] of this.drawn_) {
      if (wanted.has(part) && !fresh.some((f) => f.part === part)) continue;
      root.remove(object);
      this.drawn_.delete(part);
    }
    for (const { part, model, object } of fresh) {
      object.userData.part = part;
      root.add(object);
      this.drawn_.set(part, { object, kind: model });
      this.light_(part);
    }
    for (const room of layout.rooms) {
      const shell = this.drawn_.get(`shell ${room.id}`)?.object;
      shell?.position.set(...room.at);
      shell?.rotation.set(0, MathUtils.degToRad(room.turn), 0);
    }
    const mirrored = new Set(layout.items.filter((i) => i.mirrored).map((i) => i.part));
    for (const [part, { object }] of this.drawn_) {
      if (!part.startsWith('shell ')) this.stand_(object, part, mirrored.has(part));
    }
    this.showDoors(this.areDoorsShown_);
    root.updateMatrixWorld(true);
    this.glow_();
    this.rooms_.redrawShadows();
    if (!this.plan) return;
    this.movedAt_ = performance.now();
    await this.lay_('drag').finally(() => {
      this.movedAt_ = 0;
    });
  }

  /** Takes the light pictures from the server again, after a bake */
  async renewLight(): Promise<void> {
    await this.reloadLight_();
    for (const drawn of this.drawn_.values()) if (this.baked_.has(drawn.kind)) drawn.kind = 'old light';
  }

  /** Shows the light of the lamps as they and the parts stand now, until a bake has it. Costs no texture: it uses fewer. */
  setPreview(isOn: boolean): void {
    this.isPreview_ = isOn;
  }

  /** The ceiling lights are in the scene for good; a standing lamp shines only in the picture of the light, so the preview gives it one */
  private glow_(): void {
    this.glows_.clear();
    if (!this.isPreview_) return;
    this.furnished_.object.traverse((o) => {
      if (!isMesh(o) || (o.material as MeshStandardMaterial).name !== 'WarmLamp') return;
      const lamp = new PointLight('#ffcf94', 3, 5, 2);
      new Box3().setFromObject(o).getCenter(lamp.position);
      this.glows_.add(lamp);
    });
  }

  private stand_(object: Object3D, part: PartKey, isMirrored: boolean): void {
    const [o, x, y, z] = (
      [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ] as const
    ).map((at) => this.placement.place(part, at));
    if (!o || !x || !y || !z) return;
    const axis = (end: Vec3): Vector3 => new Vector3(end[0] - o[0], end[1] - o[1], end[2] - o[2]);
    const basis = new Matrix4().makeBasis(axis(x), axis(y), axis(z));
    if (isMirrored && basis.determinant() > 0) basis.multiply(new Matrix4().makeScale(-1, 1, 1));
    basis.setPosition(...o);
    object.matrixAutoUpdate = false;
    object.matrix.copy(basis);
    object.matrixWorldNeedsUpdate = true;
  }

  /** Lays the cables beside the page and draws them. False if another layout was shown before the end. */
  protected async lay_(kind: LayKind): Promise<boolean> {
    const laid = await this.laid_.request(kind, { kind: 'station', layout: this.layout_, choices: this.choices_ });
    if (!laid?.drawing) return false;
    this.plan = laid.plan;
    const start = performance.now();
    this.cables_.show(laid.drawing);
    performance.measure('cables:part', { start, end: performance.now() });
    this.rooms_.redrawShadows();

    return true;
  }

  /** Lays every cable as a fresh load does. False if another layout was shown before the end. */
  settle(): Promise<boolean> {
    return this.lay_('settle');
  }

  /** Units without power go dark and screens without a picture say so, as in Play */
  showFaults(lights: Lights): void {
    const before = this.faults_;
    this.faults_ = lights;
    for (const part of new Set([before, lights].flatMap(({ dark, noPicture }) => [...dark, ...noPicture]))) this.light_(part, true);
  }

  private light_(part: PartKey, isAgain = false): void {
    const unit = this.drawn_.get(part)?.object;
    const hasSupply = !this.faults_.dark.has(part);
    const hasPicture = !this.faults_.noPicture.has(part);
    if (!(unit instanceof RoomUnit) || (!isAgain && hasSupply && hasPicture)) return;
    unit.setState({ isPowered: true, ...unit.userData.state, hasSupply, hasPicture, ...(!hasSupply && { isPowered: false }) });
    unit.tick(0);
  }

  showDoors(areShown: boolean): void {
    this.areDoorsShown_ = areShown;
    for (const { object, kind } of this.drawn_.values()) if (/^rack-(?:rear-)?door/u.test(kind)) object.visible = areShown;
  }

  /** After something was shown or hidden */
  redraw(): void {
    this.rooms_.redrawShadows();
  }

  setContactShading(isOn: boolean): void {
    this.rooms_.setEffects({ ...PRESETS.high, contactShading: isOn });
  }

  resize(width: number, height: number): void {
    this.rooms_.resize(width, height);
    this.renderer_.setSize(width, height, false);
  }

  draw(dt: number): void {
    this.view.apply();
    this.rooms_.draw(dt);
  }

  ray(x: number, y: number): Raycaster {
    const ray = new Raycaster();
    this.view.apply();
    ray.setFromCamera(new Vector2(x, y), this.view.camera);

    return ray;
  }

  /** The unit or thing at a place of the picture, -1 to 1 from left and bottom */
  /** @param isBehindWalls Also what a wall hides. Glass and the outside of a wall never hide anything. */
  pickPart(x: number, y: number, isBehindWalls = true): { part: PartKey; point: Vector3 } | undefined {
    const racks = new Set(this.layout_.racks.map((r) => r.id));
    const objects = [...this.drawn_].filter(([part, d]) => d.object.visible && !(isBehindWalls && part.startsWith('shell ')) && !racks.has(part)).map(([, d]) => d.object);
    const isGlass = (o: Object3D): boolean => o instanceof Mesh && [o.material].flat().every((n) => n.transparent);
    const partOf = (o: Object3D): PartKey => {
      let up: Object3D | null = o;
      while (up && up.userData.part === undefined) up = up.parent;

      return up?.userData.part ?? '';
    };
    const hit = this.ray(x, y)
      .intersectObjects(objects, true)
      .find((h) => !(partOf(h.object).startsWith('shell ') && isGlass(h.object)));
    if (!hit) return undefined;
    const part = partOf(hit.object);

    return part === '' || part.startsWith('shell ') ? undefined : { part, point: hit.point };
  }

  pickCable(x: number, y: number): string | undefined {
    return this.cables_.pick(this.ray(x, y))?.cable;
  }

  lightCable(id: string | undefined): void {
    this.cables_.highlight(id);
  }

  /** Where a rack, unit or thing stands, as drawn */
  matrixOf(part: PartKey): Matrix4 | undefined {
    return this.drawn_.get(part)?.object.matrixWorld;
  }

  /** The height of what is under a point, and the room it is in */
  floorUnder(at: Vector3): { y: number; room: string } {
    const down = new Raycaster(new Vector3(at.x, at.y + 0.3, at.z), new Vector3(0, -1, 0));
    const objects = [...this.drawn_.values()].map((d) => d.object).filter((o) => o.visible);
    const [hit] = down.intersectObjects(objects, true);
    const room = this.layout_.rooms.find((r) => {
      const box = this.boxOf(`shell ${r.id}`);

      return box && at.x >= box.min.x && at.x <= box.max.x;
    });

    return { y: hit?.point.y ?? 0, room: (room ?? this.layout_.rooms[0]).id };
  }

  boxOf(part: PartKey): Box3 | undefined {
    const object = this.drawn_.get(part)?.object;

    return object && new Box3().setFromObject(object);
  }

  /** Outlines around parts */
  mark(marks: readonly { readonly part?: PartKey; readonly box?: Box3; readonly color: MarkColor }[]): void {
    for (const child of [...this.marks_.children]) {
      this.marks_.remove(child);
      (child as Box3Helper).dispose();
    }
    for (const { part, box, color } of marks) {
      const around = box ?? (part === undefined ? undefined : this.boxOf(part));
      if (around && !around.isEmpty()) this.marks_.add(new Box3Helper(around.clone().expandByScalar(0.004), new Color(COLORS[color])));
    }
  }

  private fill_(color: MarkColor, opacity: number): MeshBasicMaterial {
    const key = `${color} ${opacity}`;
    const material = this.fills_.get(key) ?? new MeshBasicMaterial({ color: COLORS[color], transparent: true, opacity, depthWrite: false });
    this.fills_.set(key, material);

    return material;
  }

  /** The space of `height` rack units from `u` in a rack, on its front face */
  slotBox(rackId: string, u: number, height: number): { mesh: Mesh; box: Box3 } | undefined {
    const rack = this.layout_.racks.find((r) => r.id === rackId);
    const at = rack && this.placement.place(rackId, [0, (u + height / 2) * RACK_UNIT, 0.012]);
    if (!rack || !at) return undefined;
    const mesh = new Mesh(this.box_);
    mesh.position.set(at[0], at[1], at[2]);
    mesh.scale.set(0.47, height * RACK_UNIT - 0.004, 0.012);
    mesh.rotation.y = MathUtils.degToRad(rack.turn + (this.layout_.rooms.find((r) => r.id === rack.room)?.turn ?? 0));
    mesh.updateMatrixWorld();

    return { mesh, box: new Box3().setFromObject(mesh) };
  }

  /** Lights up slots: free ones, or ones where a swap is possible */
  showSlots(slots: readonly { readonly rack: string; readonly u: number; readonly height: number; readonly color: MarkColor; readonly isStrong?: boolean }[]): void {
    this.slotMarks_.clear();
    for (const s of slots) {
      const made = this.slotBox(s.rack, s.u, s.height);
      if (!made) continue;
      made.mesh.material = this.fill_(s.color, s.isStrong ? 0.55 : 0.22);
      made.mesh.renderOrder = s.isStrong ? 2 : 1;
      this.slotMarks_.add(made.mesh);
    }
  }

  /** Every connector of the parts, in station coordinates */
  ports(): Port[] {
    const parts = [...this.layout_.racks.flatMap((r) => r.units), ...this.layout_.items];

    return parts.flatMap((p) =>
      (this.catalog_[p.model]?.ports ?? []).flatMap((type) => {
        const ref = `${p.part}:${type.label}`;
        const at = this.placement.port(ref)?.at;

        return at ? [{ ref, at }] : [];
      })
    );
  }

  showPorts(isShown: boolean, chosen?: PortRef): void {
    this.portMarks_.clear();
    if (!isShown) return;
    const used = new Set(this.layout_.cables.flatMap((c) => [c.from, c.to]));
    for (const { ref, at } of this.ports()) {
      const ball = new Mesh(this.ball_, this.fill_(ref === chosen ? 'select' : used.has(ref) ? 'swap' : 'free', 0.9));
      ball.position.set(at[0], at[1], at[2]);
      if (ref === chosen) ball.scale.setScalar(1.8);
      this.portMarks_.add(ball);
    }
  }

  /** Where a point of the station is drawn, in pixels of the canvas; undefined when behind the eye */
  screenOf(at: Vec3): { x: number; y: number } | undefined {
    this.view.apply();
    this.view.camera.updateMatrixWorld();
    const p = new Vector3(...at).project(this.view.camera);
    const { clientWidth, clientHeight } = this.renderer_.domElement;

    return p.z < 1 ? { x: ((p.x + 1) / 2) * clientWidth, y: ((1 - p.y) / 2) * clientHeight } : undefined;
  }

  /** The turn of what a thing stands on, to measure a step of the pointer in its frame */
  frameOf(part: PartKey): Matrix4 {
    const item = this.layout_.items.find((i) => i.part === part);
    if (!item) return new Matrix4();
    const base = item.on === undefined ? undefined : this.drawn_.get(item.on)?.object;
    if (base) return new Matrix4().extractRotation(base.matrix);

    return new Matrix4().makeRotationY(MathUtils.degToRad(this.layout_.rooms.find((r) => r.id === item.room)?.turn ?? 0));
  }

  dispose(): void {
    this.laid_.end();
    this.cables_.dispose();
    this.rooms_.dispose();
    this.box_.dispose();
    this.ball_.dispose();
    for (const m of this.fills_.values()) m.dispose();
    this.renderer_.dispose();
  }
}
