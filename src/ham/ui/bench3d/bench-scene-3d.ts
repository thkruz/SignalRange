/**
 * @file bench-scene-3d - Draws the 3D bench: the room, the equipment, the cables and the highlight outline
 * @description Loaded on demand (it brings three.js with it). Everything else talks to it through Bench3dStage.
 */

import type { Pose } from '@app/site3d/interaction/camera';
import type { Area } from '@app/site3d/interaction/pick-areas';
import type { PickablePart } from '@app/site3d/interaction/place';
import type { Vec3 } from '@app/site3d/interaction/projection';
import { RoomPicking } from '@app/site3d/interaction/room-picking';
import type { SceneChange, StageScene } from '@app/site3d/interaction/stage';
import type { PlacedItem } from '@app/site3d/layout/site-layout';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { type BenchState, devPick, type PlacedPart } from './bench-layout-3d';
import { drawCable, PartsLibrary } from './bench-parts-3d';
import type { BenchPlace } from './places';

export interface BenchView3dState extends BenchState {
  place: BenchPlace;
  scenery: readonly PlacedItem[];
  /** A part is being moved: what can be clicked is worked out when it stops */
  isMoving: boolean;
}

const RAD = Math.PI / 180;
/** Smallest radius of the clickable area of a connector, meters */
const EASY = 0.011;

export class BenchScene3d implements StageScene<BenchView3dState> {
  readonly canvas: HTMLCanvasElement;
  private readonly scene_ = new THREE.Scene();
  private readonly camera_ = new THREE.PerspectiveCamera(50, 1.6, 0.02, 30);
  private readonly composer_: EffectComposer;
  private readonly shading_: GTAOPass;
  private readonly picking_: RoomPicking;
  private readonly equipment_ = new THREE.Group();
  private readonly parts_ = new Map<string, { group: THREE.Group; model: string }>();
  private readonly cables_ = new Map<string, { group: THREE.Group; line: THREE.Group; plugs: THREE.Group[] }>();
  /** Geometry of the cables and hit areas drawn now */
  private drawn_: THREE.BufferGeometry[] = [];
  private hits_: THREE.BufferGeometry[] = [];
  private screen_: THREE.MeshStandardMaterial | null = null;
  private pictures_: THREE.CanvasTexture[] | null = null;
  private size_: [number, number] = [4, 4];
  private quality_ = 1;
  private isRefit_ = false;

  private constructor(
    private readonly renderer_: THREE.WebGLRenderer,
    private readonly library_: PartsLibrary
  ) {
    this.canvas = renderer_.domElement;
    this.camera_.rotation.order = 'YXZ';
    this.scene_.add(this.equipment_);
    this.composer_ = new EffectComposer(renderer_, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.shading_ = new GTAOPass(this.scene_, this.camera_, 4, 4);
    this.shading_.updateGtaoMaterial({ radius: 0.09, distanceExponent: 1.3, thickness: 1, scale: 1.1, samples: 16 });
    this.shading_.blendIntensity = 0.9;
    this.picking_ = new RoomPicking(this.scene_, this.camera_, []);
    for (const pass of [new RenderPass(this.scene_, this.camera_), this.shading_, this.picking_.pass, new OutputPass()]) this.composer_.addPass(pass);
  }

  /** Null when this machine has no real 3D hardware (the drawn bench is used instead) */
  static async create(state: BenchView3dState): Promise<BenchScene3d | null> {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
    if (!context) return null;
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.25;
    try {
      const library = new PartsLibrary();
      await library.load([...state.scenery.map((i) => i.model), ...state.parts.flatMap((p) => p.model.model ?? [])], renderer.capabilities.getMaxAnisotropy());
      const scene = new BenchScene3d(renderer, library);
      scene.furnish_(state);
      scene.setState(state);
      renderer.setRenderTarget(scene.composer_.renderTarget1);
      const compiled = renderer.compileAsync(scene.scene_, scene.camera_);
      renderer.setRenderTarget(null);
      await compiled;

      return scene;
    } catch (error) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw error;
    }
  }

  /** Room, lamps and the things that only stand there */
  private furnish_({ place, scenery }: BenchView3dState): void {
    const { scene_: scene, library_: lib } = this;
    const pmrem = new THREE.PMREMGenerator(this.renderer_);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.42;
    pmrem.dispose();
    scene.background = new THREE.Color('#1b1f22');
    const shell = place.layout.rooms.find((r) => r.id === place.room)?.shell;
    const [w, h, d] = place.catalog[shell ?? '']?.size ?? [3.2, 2.3, 2.6];
    const t = 0.05;
    scene.add(
      lib.block([w, t, d], 'Floor', [0, -t, 0]),
      lib.block([w, h, t], 'Wall', [0, 0, -d / 2 - t / 2]),
      lib.block([t, h, d], 'Wall', [-w / 2 - t / 2, 0, 0]),
      lib.block([t, h, d], 'Wall', [w / 2 + t / 2, 0, 0])
    );
    const groups = new Map<string, THREE.Object3D>();
    for (const item of scenery) {
      const parent = item.on ? groups.get(item.on) : scene;
      if (!parent) continue;
      const object = this.furniture_(item, place);
      object.position.set(...item.at);
      object.rotation.set(item.rot[0] * RAD, item.rot[1] * RAD, item.rot[2] * RAD, 'YXZ');
      parent.add(object);
      groups.set(item.part, object);
    }
    const lamp = new THREE.DirectionalLight('#fff1dc', 2.3);
    lamp.position.set(-0.75, 2.6, 0.55);
    lamp.target.position.set(0.15, 0.76, -0.9);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(4096, 4096);
    Object.assign(lamp.shadow.camera, { left: -1.4, right: 1.4, top: 1.1, bottom: -1.1, near: 0.3, far: 4.5 });
    lamp.shadow.normalBias = 0.0015;
    lamp.shadow.bias = -0.0002;
    lamp.shadow.radius = 3;
    const fill = new THREE.DirectionalLight('#cfe0f2', 0.6);
    fill.position.set(1.4, 1.8, 0.8);
    scene.add(lamp, lamp.target, fill);
  }

  private furniture_({ model, part }: PlacedItem, { catalog, bench }: BenchPlace): THREE.Object3D {
    const lib = this.library_;
    const made = lib.model(model);
    if (made) return made;
    const size = catalog[model]?.size ?? [0.1, 0.1, 0.1];
    const [w, h, d] = size;
    if (part !== bench) return lib.block(size, h < 0.03 ? 'WoodDark' : 'Box');
    const table = new THREE.Group();
    table.add(lib.block([w, 0.035, d], 'Wood', [0, h - 0.035, 0]));
    for (const x of [-1, 1]) for (const z of [-1, 1]) table.add(lib.block([0.06, h - 0.035, 0.06], 'WoodDark', [x * (w / 2 - 0.05), 0, z * (d / 2 - 0.05)]));

    return table;
  }

  setState(state: BenchView3dState): SceneChange {
    const pickables: PickablePart[] = [];
    this.placeParts_(state.parts, pickables);
    this.placeCables_(state, pickables);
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

  private placeParts_(parts: readonly PlacedPart[], pickables: PickablePart[]): void {
    const here = new Set(parts.map((p) => p.id));
    for (const [id, { group }] of this.parts_) {
      if (!here.has(id)) {
        group.removeFromParent();
        this.parts_.delete(id);
      }
    }
    for (const { id, label, model, at, yaw, isOn } of parts) {
      const key = `${model.model ?? 'box'}|${label}`;
      let known = this.parts_.get(id);
      if (known?.model !== key) {
        known?.group.removeFromParent();
        known = { group: this.library_.part(id, label, model), model: key };
        this.parts_.set(id, known);
        this.equipment_.add(known.group);
      }
      known.group.position.set(...at);
      known.group.rotation.set(0, yaw * RAD, 0);
      if (model.model === 'laptop')
        this.showScreen_(
          known.group,
          isOn,
          parts.some((p) => p.model.model === 'sdr-dongle' && p.isOn)
        );
      pickables.push({ id: devPick(id), name: label, object: known.group });
    }
  }

  /** The laptop shows the receiver program while it is on */
  private showScreen_(laptop: THREE.Group, isOn: boolean, hasReceiver: boolean): void {
    this.pictures_ ??= [waterfall(false), waterfall(true)].map((c) => Object.assign(new THREE.CanvasTexture(c), { colorSpace: THREE.SRGBColorSpace, flipY: false }));
    this.screen_ ??= new THREE.MeshStandardMaterial({ name: 'Screen', color: '#050607', roughness: 0.5, emissive: '#ffffff', emissiveMap: this.pictures_[0] });
    this.screen_.emissiveMap = this.pictures_[hasReceiver ? 1 : 0];
    this.screen_.emissiveIntensity = isOn ? 1 : 0;
    laptop.traverse((o) => {
      if (o instanceof THREE.Mesh && (o.material as THREE.Material).name === 'Screen' && this.screen_) o.material = this.screen_;
    });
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
      pickables.push({ id: devPick(cable.id), name: cable.id, object: known.line, reach: 'cable', over });
      for (const [i, plug] of plugs.entries()) {
        this.fill_(known.plugs[i], plug);
        pickables.push({ id: cable.plugs[i].pick, name: cable.id, object: known.plugs[i], reach: 'plug', over: [...over, devPick(cable.id)] });
      }
    }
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
    for (const picture of this.pictures_ ?? []) picture.dispose();
    this.screen_?.dispose();
    this.scene_.environment?.dispose();
    this.composer_.dispose();
    this.renderer_.dispose();
    this.renderer_.forceContextLoss();
    this.canvas.remove();
  }
}

/** A still of the receiver program: spectrum over waterfall, or empty without a receiver */
function waterfall(hasReceiver: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [1024, 640];
  const g = canvas.getContext('2d');
  if (!g) return canvas;
  g.fillStyle = '#0a1013';
  g.fillRect(0, 0, 1024, 640);
  g.fillStyle = '#1c262b';
  g.fillRect(0, 0, 1024, 46);
  g.fillStyle = '#e6eaec';
  g.font = '600 26px sans-serif';
  g.fillText('SignalBench', 18, 32);
  if (!hasReceiver) {
    g.textAlign = 'center';
    g.fillText('No receiver connected', 512, 340);

    return canvas;
  }
  let seed = 7;
  const noise = (): number => {
    seed = (seed * 16807) % 2147483647;

    return seed / 2147483647;
  };
  const strong = (x: number): number => Math.exp(-(((x - 620) / 16) ** 2)) + 0.4 * Math.exp(-(((x - 260) / 9) ** 2));
  g.strokeStyle = '#7fd3e8';
  g.lineWidth = 2;
  g.beginPath();
  for (let x = 0; x < 1024; x += 3) g.lineTo(x, 262 - strong(x) * 150 - noise() * 22);
  g.stroke();
  for (let y = 290; y < 640; y += 4) {
    for (let x = 0; x < 1024; x += 4) {
      const v = Math.min(1, strong(x) * (0.75 + noise() * 0.3) + noise() * 0.24);
      g.fillStyle = `hsl(${225 - v * 175} 75% ${8 + v * 52}%)`;
      g.fillRect(x, y, 4, 4);
    }
  }

  return canvas;
}
