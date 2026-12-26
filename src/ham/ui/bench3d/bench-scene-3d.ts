/**
 * @file bench-scene-3d - Draws the 3D bench: the room, the equipment, the cables and the highlight outline
 * @description Loaded on demand (it brings three.js with it). Everything else talks to it through Bench3dStage.
 */

import { deviceIsFree } from '@app/cctv/indoor/prepare';
import { acceptsSlowGraphics, isUsable } from '@app/graphics/graphics-check';
import type { AntennaPlace } from '@app/ham/ham-types';
import type { Pose } from '@app/site3d/interaction/camera';
import type { Area } from '@app/site3d/interaction/pick-areas';
import type { PickablePart } from '@app/site3d/interaction/place';
import type { Vec3 } from '@app/site3d/interaction/projection';
import { RoomPicking } from '@app/site3d/interaction/room-picking';
import type { SceneChange, StageScene } from '@app/site3d/interaction/stage';
import type { PlacedItem, SiteLayout } from '@app/site3d/layout/site-layout';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import type { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { type BenchState, devPick, type PlacedMark, placePick, TAG_SIZE } from './bench-layout-3d';
import { OUTSIDE_LEAD } from './bench-models';
import { drawCable, PartsLibrary } from './bench-parts-3d';
import type { BenchScreen } from './bench-screen';
import type { InstrumentScreens } from './instrument-screens';
import type { BenchPlace, FurnishedRoom } from './places';
import { ANTENNA_KIT, KIT_MODELS } from './sdr-parts';

export interface BenchView3dState extends BenchState {
  place: BenchPlace;
  scenery: readonly PlacedItem[];
  /** What the laptop shows, painted by the view */
  screen: BenchScreen;
  /** What the other screens on the bench show */
  instruments?: InstrumentScreens;
  /** A part is being moved: what can be clicked is worked out when it stops */
  isMoving: boolean;
}

const RAD = Math.PI / 180;
/** Smallest radius of the clickable area of a connector, meters */
const EASY = 0.011;

/** The antenna is put together from models of its own; any part or plug of the kit may come later */
export const modelsToLoad = (state: BenchView3dState): string[] => [
  ...state.parts.flatMap((p) => p.model.model ?? []).filter((m) => m !== ANTENNA_KIT && m !== OUTSIDE_LEAD),
  ...KIT_MODELS,
];

export class BenchScene3d implements StageScene<BenchView3dState> {
  readonly canvas: HTMLCanvasElement;
  private readonly scene_: THREE.Scene;
  private readonly camera_ = new THREE.PerspectiveCamera(50, 1.6, 0.02, 200);
  private readonly composer_: EffectComposer;
  private readonly shading_: GTAOPass;
  private readonly picking_: RoomPicking;
  private readonly equipment_ = new THREE.Group();
  private readonly parts_ = new Map<string, { group: THREE.Group; model: string }>();
  private readonly cables_ = new Map<string, { group: THREE.Group; line: THREE.Group; plugs: THREE.Group[] }>();
  /** Geometry of the cables and hit areas drawn now */
  private drawn_: THREE.BufferGeometry[] = [];
  private hits_: THREE.BufferGeometry[] = [];
  private readonly marks_ = new THREE.Group();
  /** The marks' names, drawn after the contact shading so that it does not darken them */
  private readonly names_ = new THREE.Scene();
  private readonly ring_ = new THREE.TorusGeometry(0.07, 0.006, 10, 48);
  private readonly red_ = new THREE.MeshBasicMaterial({ color: '#ba160c', toneMapped: false });
  private readonly tags_ = new Map<AntennaPlace, THREE.SpriteMaterial>();
  private screen_: THREE.MeshStandardMaterial | null = null;
  private picture_: THREE.CanvasTexture | null = null;
  /** By part id: the screens of the instruments, each with the version of its canvas that the card has */
  private readonly faces_ = new Map<string, { material: THREE.MeshStandardMaterial; map: THREE.CanvasTexture; version: number }>();
  private instruments_: InstrumentScreens | null = null;
  private size_: [number, number] = [4, 4];
  private quality_ = 1;
  private isRefit_ = false;

  private constructor(
    private readonly renderer_: THREE.WebGLRenderer,
    private readonly library_: PartsLibrary,
    private readonly room_: FurnishedRoom,
    scene: THREE.Scene
  ) {
    this.canvas = renderer_.domElement;
    this.scene_ = scene;
    this.camera_.rotation.order = 'YXZ';
    this.scene_.add(this.equipment_, this.marks_);
    this.composer_ = new EffectComposer(renderer_, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.shading_ = room_.contactShading(this.camera_);
    this.picking_ = new RoomPicking(this.scene_, this.camera_, [], [...room_.overlays]);
    const names = new RenderPass(this.names_, this.camera_);
    names.clear = false;
    for (const pass of [new RenderPass(this.scene_, this.camera_), this.shading_, names, this.picking_.pass, new OutputPass()]) this.composer_.addPass(pass);
  }

  /** Null without real 3D hardware, unless the player chose slow 3D (the bench then shows a status) */
  static async create(state: BenchView3dState, step: (phase: string) => void = () => undefined): Promise<BenchScene3d | null> {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !acceptsSlowGraphics() });
    if (!isUsable(context)) return null;
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NeutralToneMapping;
    try {
      const world = new THREE.Scene();
      const { place } = state;
      const models = modelsToLoad(state);
      const room = await place.furnish(world, renderer, leftOut(place.layout, state.scenery), place.layout, { step, soon: models });
      step('parts');
      const library = new PartsLibrary();
      await library.load(models, room.model);
      step('shaders');
      const scene = new BenchScene3d(renderer, library, room, world);
      scene.setState(state);
      renderer.setRenderTarget(scene.composer_.renderTarget1);
      const compiled = renderer.compileAsync(scene.scene_, scene.camera_);
      renderer.setRenderTarget(null);
      await compiled;
      step('first picture');
      scene.drawAll_();
      await deviceIsFree(renderer);

      return scene;
    } catch (error) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw error;
    }
  }

  /**
   * Draw everything once while the player still reads that the bench is being set up. Where shaders are built one by one,
   * the first picture takes ten seconds.
   */
  private drawAll_(): void {
    const culled: THREE.Object3D[] = [];
    this.scene_.traverse((o) => {
      if (o.frustumCulled) culled.push(o);
      o.frustumCulled = false;
    });
    this.composer_.render();
    for (const o of culled) o.frustumCulled = true;
  }

  setState(state: BenchView3dState): SceneChange {
    const pickables: PickablePart[] = [];
    this.placeParts_(state, pickables);
    this.placeCables_(state, pickables);
    this.placeMarks_(state.marks, pickables);
    this.renderer_.shadowMap.needsUpdate = true;
    if (state.isMoving) return 'picture';
    for (const g of this.hits_) g.dispose();
    this.hits_ = [];
    for (const { pick, at, out, radius, over } of state.jacks) {
      const r = Math.max(EASY, radius * 1.25);
      const geometry = new THREE.SphereGeometry(r, 14, 10).translate(at[0] + out[0] * r * 0.4, at[1] + out[1] * r * 0.4, at[2] + out[2] * r * 0.4);
      this.hits_.push(geometry);
      pickables.push({ id: pick, name: pick, hit: { geometry }, over });
    }
    this.picking_.setParts(pickables);

    return 'things';
  }

  private placeParts_({ parts, screen, instruments }: BenchView3dState, pickables: PickablePart[]): void {
    const here = new Set(parts.map((p) => p.id));
    for (const [id, { group }] of this.parts_) {
      if (!here.has(id)) {
        group.removeFromParent();
        this.parts_.delete(id);
      }
    }
    for (const { id, label, model, at, yaw, lit, seat, antennaPlace } of parts) {
      const key = `${model.model ?? 'box'}|${label}|${antennaPlace ?? ''}|${JSON.stringify(model.dipole ?? null)}`;
      let known = this.parts_.get(id);
      if (known?.model !== key) {
        known?.group.removeFromParent();
        const group = model.model === ANTENNA_KIT ? this.library_.antenna(seat && local(seat, at, yaw)) : this.library_.part(id, label, model);
        group.name = id;
        if (model.model && model.tilt) for (const drawn of group.children) drawn.rotation.x = model.tilt * RAD;
        known = { group, model: key };
        this.parts_.set(id, known);
        this.equipment_.add(known.group);
      }
      known.group.position.set(...at);
      known.group.rotation.set(0, yaw * RAD, 0);
      if (model.model === 'laptop') this.showScreen_(known.group, screen);
      else {
        if (model.model && lit) this.library_.lamps(known.group, model.model, lit);
        if (instruments) this.showFace_(id, known.group, instruments);
      }
      pickables.push({ id: devPick(id), name: label, object: known.group });
    }
  }

  private showScreen_(laptop: THREE.Group, screen: BenchScreen): void {
    this.picture_ ??= Object.assign(new THREE.CanvasTexture(screen.canvas), { colorSpace: THREE.SRGBColorSpace, flipY: false });
    this.screen_ ??= new THREE.MeshStandardMaterial({ name: 'Screen', color: '#050607', roughness: 0.5, emissive: '#ffffff', emissiveMap: this.picture_ });
    laptop.traverse((o) => {
      if (o instanceof THREE.Mesh && o.userData.surface === 'Screen' && this.screen_) o.material = this.screen_;
    });
  }

  private showFace_(id: string, part: THREE.Group, instruments: InstrumentScreens): void {
    this.instruments_ = instruments;
    const screen = instruments.get(id);
    if (!screen) return;
    let face = this.faces_.get(id);
    if (!face) {
      const map = Object.assign(new THREE.CanvasTexture(screen.canvas), { colorSpace: THREE.SRGBColorSpace, flipY: false, anisotropy: 8 });
      const material = new THREE.MeshStandardMaterial({ name: 'Screen', color: '#050607', roughness: 0.4, emissive: '#ffffff', emissiveMap: map });
      face = { material, map, version: screen.version };
      this.faces_.set(id, face);
    }
    // The scene outlives a view: the canvas is the one of the view that is open now
    if (face.map.image !== screen.canvas) {
      face.map.image = screen.canvas;
      face.map.needsUpdate = true;
    }
    const { material } = face;
    part.traverse((o) => {
      if (o instanceof THREE.Mesh && o.userData.surface === 'Screen') o.material = material;
    });
  }

  /** A screen was painted again; only the canvases that changed go to the card */
  screenPainted(): void {
    if (this.picture_) this.picture_.needsUpdate = true;
    for (const [id, face] of this.faces_) {
      const version = this.instruments_?.get(id)?.version;
      if (version === undefined || version === face.version) continue;
      face.version = version;
      face.map.needsUpdate = true;
    }
  }

  private placeCables_({ cables, parts }: BenchState, pickables: PickablePart[]): void {
    for (const g of this.drawn_) g.dispose();
    this.drawn_ = [];
    const over = parts.map((p) => devPick(p.id));
    const here = new Set(cables.map((c) => c.id));
    for (const [id, { group }] of this.cables_) {
      if (!here.has(id)) {
        group.removeFromParent();
        this.cables_.delete(id);
      }
    }
    for (const cable of cables) {
      let known = this.cables_.get(cable.id);
      if (!known) {
        known = { group: new THREE.Group(), line: new THREE.Group(), plugs: cable.plugs.map(() => new THREE.Group()) };
        known.group.add(known.line, ...known.plugs);
        this.cables_.set(cable.id, known);
        this.equipment_.add(known.group);
      }
      const { cable: line, plugs } = drawCable(cable);
      this.fill_(known.line, line);
      if (!cable.isFixed) pickables.push({ id: devPick(cable.id), name: cable.id, object: known.line, reach: 'cable', over });
      for (const [i, plug] of plugs.entries()) {
        const made = this.library_.plug(cable.plugs[i], cable.radius);
        if (made) known.plugs[i].clear().add(made);
        else this.fill_(known.plugs[i], plug);
        if (!cable.plugs[i].pick.startsWith('fixed:'))
          pickables.push({ id: cable.plugs[i].pick, name: cable.id, object: known.plugs[i], reach: 'plug', over: [...over, devPick(cable.id)] });
      }
    }
  }

  /** Rings on the places an antenna can be set down, with their names */
  private placeMarks_(marks: BenchState['marks'], pickables: PickablePart[]): void {
    this.marks_.clear();
    this.names_.clear();
    for (const { place, at, tag } of marks) {
      const mark = new THREE.Group();
      // The mast is far off, so its mark is larger
      const size = place === 'mast' ? 4 : 1;
      mark.position.set(...at);
      mark.scale.setScalar(size);
      const ring = new THREE.Mesh(this.ring_, this.red_);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.002;
      mark.add(ring);
      this.marks_.add(mark);
      const name = new THREE.Group();
      name.position.copy(mark.position);
      name.scale.copy(mark.scale);
      name.add(this.tag_(place, tag));
      this.names_.add(name);
      pickables.push({ id: placePick(place), name: PLACE_NAMES[place], object: mark });
    }
  }

  private tag_(place: AntennaPlace, at: PlacedMark['tag']): THREE.Sprite {
    let material = this.tags_.get(place);
    if (!material) {
      const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 96 });
      const g = canvas.getContext('2d');
      if (g) {
        g.fillStyle = '#ba160c';
        g.beginPath();
        g.roundRect(0, 0, 320, 96, 20);
        g.fill();
        g.fillStyle = '#ffffff';
        g.font = '700 46px sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(PLACE_NAMES[place], 160, 50, 300);
      }
      const map = Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.SRGBColorSpace });
      material = new THREE.SpriteMaterial({ map, depthTest: false, toneMapped: false });
      this.tags_.set(place, material);
    }
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(...TAG_SIZE, 1);
    sprite.position.set(...at, 0);

    return sprite;
  }

  private fill_(group: THREE.Group, shapes: ReturnType<typeof drawCable>['cable']): void {
    group.clear();
    for (const [look, shape] of shapes) {
      const mesh = new THREE.Mesh(shape.geometry(), this.library_.look(look));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.drawn_.push(mesh.geometry);
      group.add(mesh);
    }
  }

  resize(width: number, height: number): void {
    if (this.size_[0] !== width || this.size_[1] !== height) {
      this.size_ = [width, height];
      this.fit_();
    }
  }

  coarser(): boolean {
    if (this.quality_ < 0.55) {
      if (!this.shading_.enabled) return false;
      this.shading_.enabled = false;
    } else {
      this.quality_ *= 0.8;
      this.isRefit_ = true;
    }

    return true;
  }

  private fit_(): void {
    const [w, h] = this.size_;
    // At most about 1440p worth of pixels
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(3_700_000 / (w * h))) * this.quality_;
    this.renderer_.setPixelRatio(ratio);
    this.renderer_.setSize(w, h, false);
    this.composer_.setPixelRatio(ratio);
    this.composer_.setSize(w, h);
  }

  draw(pose: Pose): void {
    // A new size empties the picture, so it waits for the drawing that fills it again
    if (this.isRefit_) {
      this.isRefit_ = false;
      this.fit_();
    }
    const c = this.camera_;
    c.position.set(...pose.from);
    c.rotation.set(pose.pitch, pose.yaw, 0);
    c.fov = pose.fov;
    c.aspect = this.size_[0] / this.size_[1];
    c.updateProjectionMatrix();
    this.picking_.follow();
    this.composer_.render();
  }

  look(standing: boolean): void {
    this.picking_.look(this.renderer_, this.size_[0], this.size_[1], standing);
  }

  areas(keys: readonly string[]): ReadonlyMap<string, Area> {
    return this.picking_.areas(keys);
  }

  pointsOf(part: string): readonly Vec3[] {
    return this.picking_.pointsOf(part);
  }

  highlight(keys: readonly string[]): void {
    this.picking_.highlight(keys);
  }

  dispose(): void {
    for (const g of [...this.drawn_, ...this.hits_]) g.dispose();
    this.picking_.dispose();
    this.library_.dispose();
    this.picture_?.dispose();
    this.ring_.dispose();
    this.red_.dispose();
    for (const m of this.tags_.values()) {
      m.map?.dispose();
      m.dispose();
    }
    this.screen_?.dispose();
    for (const { material, map } of this.faces_.values()) {
      material.dispose();
      map.dispose();
    }
    this.faces_.clear();
    this.room_.dispose();
    this.composer_.dispose();
    this.renderer_.dispose();
    this.renderer_.forceContextLoss();
    this.canvas.remove();
  }
}

export const PLACE_NAMES: Readonly<Record<AntennaPlace, string>> = { bench: 'Bench', sill: 'Window sill', mast: 'Mast' };

/** A point of the room in the axes of a part that stands at `at`, turned by `yaw` degrees */
function local(point: Vec3, at: Vec3, yaw: number): Vec3 {
  const v = new THREE.Vector3(point[0] - at[0], point[1] - at[1], point[2] - at[2]).applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw * RAD);

  return [v.x, v.y, v.z];
}

/** Items of the room's layout that are not scenery here, and everything that stands on them */
function leftOut(layout: SiteLayout, scenery: readonly PlacedItem[]): Set<string> {
  const kept = new Set(scenery.map((i) => i.part));
  const out = new Set(layout.items.filter((i) => !kept.has(i.part)).map((i) => i.part));
  for (const item of layout.items) if (item.on && out.has(item.on)) out.add(item.part);

  return out;
}
