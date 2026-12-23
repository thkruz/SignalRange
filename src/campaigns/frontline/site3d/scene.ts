/**
 * @file scene - Draws the 3D site: renderer, camera walks, contact shading, bloom and the highlight outline
 * @description Loaded on demand (it brings three.js with it). Everything else talks to it through Site3dStage.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { Pose } from './camera';
import { CONNECTIONS, CORD_ITEMS, type CordPiece, connectionPieces, cordPieces, cordsByPlug, cordsLeft, trianglesOf } from './connectors';
import { FaultView } from './faults';
import HANGING from './hanging.json';
import { HangingPlugs } from './hanging-plugs';
import { doorSheet, markCorners } from './overlay';
import type { Area } from './pick-areas';
import { Picker } from './picker';
import type { Vec3 } from './projection';
import { cordKey, type SiteMode3d } from './site3d-map';
import type { SiteState } from './site3d-state';
import { buildWorld, type SceneLayout, type World } from './world';

/** What a camera adds: a slightly soft lens, darker corners, grain that shows most in the shadows, and a print's contrast */
const CAMERA = {
  uniforms: { tDiffuse: { value: null }, px: { value: new THREE.Vector2() }, seed: { value: 0 } },
  vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec2 u; uniform sampler2D tDiffuse; uniform vec2 px; uniform float seed;
    float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
    float n(vec2 p){ vec2 i=floor(p),f=fract(p); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y)-.5; }
    void main(){ vec2 d=u-.5; float r=dot(d,d); vec2 ca=d*r*.0022;
      vec3 mid=vec3(texture2D(tDiffuse,u-ca).r,texture2D(tDiffuse,u).g,texture2D(tDiffuse,u+ca).b);
      vec3 near=(texture2D(tDiffuse,u+px*vec2(.8,.3)).rgb+texture2D(tDiffuse,u-px*vec2(.8,.3)).rgb+texture2D(tDiffuse,u+px*vec2(-.3,.8)).rgb+texture2D(tDiffuse,u+px*vec2(.3,-.8)).rgb)*.25;
      vec3 c=mix(mid,near,.38+.5*r);
      float l=dot(c,vec3(.2126,.7152,.0722));
      c=mix(vec3(l),c,.94); c=mix(c,c*c*(3.-2.*c),.36);
      c*=1.-.46*r;
      vec2 g=u/px/1.35+seed*vec2(37.,17.); vec3 grain=vec3(n(g))+.35*vec3(n(g+91.),n(g+47.),n(g+13.));
      c+=grain*mix(.034,.014,smoothstep(.05,.7,l));
      gl_FragColor=vec4(c,1.); }`,
};

/** Exposure */
const OUTSIDE = 1.5;
const INSIDE = 3.9;

/** Outline points kept per object: enough for a tight outline from any side */
const DIRECTIONS = 220;

function outlinePoints(item: THREE.Object3D): Vec3[] {
  const best = new Float64Array(DIRECTIONS).fill(Number.NEGATIVE_INFINITY);
  const found: Vec3[] = new Array(DIRECTIONS);
  const dirs = Array.from({ length: DIRECTIONS }, (_, i): Vec3 => {
    const y = 1 - (2 * i + 1) / DIRECTIONS;
    const a = i * 2.399963;
    const r = Math.sqrt(1 - y * y);

    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });
  item.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) {
      return;
    }
    const p = (o.geometry as THREE.BufferGeometry).getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      for (let k = 0; k < DIRECTIONS; k++) {
        const d = dirs[k][0] * x + dirs[k][1] * y + dirs[k][2] * z;
        if (d > best[k]) {
          best[k] = d;
          found[k] = [x, y, z];
        }
      }
    }
  });

  return [...new Set(found.filter(Boolean).map((p) => p.join()))].map((s) => s.split(',').map(Number) as unknown as Vec3);
}

/** Contact shading that leaves out nets, plants and clear sheets */
class ContactShading extends GTAOPass {
  skip: THREE.Object3D[] = [];

  override render(...args: Parameters<GTAOPass['render']>): void {
    const shown = this.skip.filter((o) => o.visible);
    for (const o of shown) o.visible = false;
    // The hidden things must stay in the color picture, which is already drawn at this point
    super.render(...args);
    for (const o of shown) o.visible = true;
  }
}

/** The highlight looks at the models only: snow, nets, dirt and damage on a thing do not change how it lights up */
class Highlight extends OutlinePass {
  faults: () => readonly THREE.Object3D[] = () => [];

  override render(...args: Parameters<OutlinePass['render']>): void {
    const shown = this.faults().filter((o) => o.visible);
    for (const o of shown) o.visible = false;
    super.render(...args);
    for (const o of shown) o.visible = true;
  }
}

/** A connection lit up on its own is drawn this much closer to the eye than the model it is part of, meters */
const LIFT = 0.0015;

const pointsIn = (g?: THREE.BufferGeometry): THREE.Vector3[] => (g ? trianglesOf(g).flat() : []);

export class SiteScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer_: THREE.WebGLRenderer;
  private readonly camera_ = new THREE.PerspectiveCamera(50, 1.6, 0.04, 1500);
  private readonly composer_: EffectComposer;
  private readonly shading_: ContactShading;
  private readonly outline_: Highlight;
  private readonly lens_ = new ShaderPass(CAMERA);
  private readonly outlines_ = new Map<string, Vec3[]>();
  private readonly faults_: FaultView;
  private readonly picker_: Picker;
  private readonly connectors_ = new Map<string, THREE.Group>();
  private readonly hanging_: HangingPlugs;
  /** The pieces of every connection while its plug is in */
  private readonly pieces_ = new Map<string, Map<string, THREE.BufferGeometry>>();
  /** The cords in the shared wiring while every plug is in */
  private readonly cords_: CordPiece[];
  private readonly unseen_ = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  private lit_: string[] = [];
  private size_ = [0, 0];
  private quality_ = 1;

  private constructor(
    renderer: THREE.WebGLRenderer,
    private readonly world_: World,
    private readonly mode_: SiteMode3d
  ) {
    this.renderer_ = renderer;
    this.canvas = renderer.domElement;
    this.camera_.rotation.order = 'YXZ';
    this.composer_ = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.shading_ = new ContactShading(world_.scene, this.camera_, 4, 4);
    this.shading_.skip = world_.skipOcclusion;
    this.shading_.updateGtaoMaterial({ radius: 0.4, distanceExponent: 1.3, thickness: 1, scale: 1.15, samples: 16 });
    this.shading_.blendIntensity = 0.95;
    this.outline_ = new Highlight(new THREE.Vector2(4, 4), world_.scene, this.camera_);
    this.outline_.visibleEdgeColor.set(0xffd866);
    // Nothing shows through walls and ground: a cable behind the canvas would look like a line drawn across it
    this.outline_.hiddenEdgeColor.set(0x000000);
    Object.assign(this.outline_, { edgeStrength: 5, edgeGlow: 0.5, edgeThickness: 2, enabled: false });
    for (const pass of [
      new RenderPass(world_.scene, this.camera_),
      this.shading_,
      new UnrealBloomPass(new THREE.Vector2(4, 4), 0.09, 0.5, 2.2),
      this.outline_,
      new OutputPass(),
      this.lens_,
    ]) {
      this.composer_.addPass(pass);
    }
    for (const [name, item] of world_.items) {
      this.outlines_.set(name, outlinePoints(item));
    }
    this.hanging_ = new HangingPlugs(world_.items, HANGING[mode_]);
    this.faults_ = new FaultView(world_, mode_, (id, at) => this.hanging_.moved(id, at));
    this.outline_.faults = () => this.faults_.added;
    for (const [key, connection] of Object.entries(CONNECTIONS)) {
      const corners = markCorners(mode_, key);
      if (corners.length > 0) this.pieces_.set(key, connectionPieces(connection, corners, world_.items));
    }
    this.cords_ = cordPieces((key) => markCorners(mode_, key), world_.items);
    this.picker_ = new Picker(world_.scene, world_.items, world_.skipOcclusion, this.pieces_, this.cords_, mode_ === 'camp' ? doorSheet() : null);
    this.addConnectors_(new Map([...this.pieces_, ...cordsByPlug(this.cords_)]));
  }

  /** Null when this machine has no real 3D hardware (the painted site is used instead) */
  static async create(mode: SiteMode3d, layout: unknown, state: SiteState): Promise<SiteScene | null> {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
    if (!context) {
      return null;
    }
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.AgXToneMapping;
    try {
      const world = await buildWorld(mode, layout as SceneLayout, renderer);
      const scene = new SiteScene(renderer, world, mode);
      // Shaders depend on where they draw to: build them for the off-screen pictures, in the background, before anything draws
      renderer.setRenderTarget(scene.composer_.renderTarget1);
      const compiled = renderer.compileAsync(world.scene, scene.camera_);
      renderer.setRenderTarget(null);
      await compiled;
      scene.setState(state);

      return scene;
    } catch (error) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw error;
    }
  }

  /** Every connection as a thing of its own that only the highlight can see */
  private addConnectors_(pieces: ReadonlyMap<string, ReadonlyMap<string, THREE.BufferGeometry>>): void {
    for (const [key, found] of pieces) {
      const group = new THREE.Group();
      group.visible = false;
      group.userData.through = true;
      this.fill_(group, found);
      this.connectors_.set(key, group);
      this.world_.scene.add(group);
      this.shading_.skip.push(group);
    }
  }

  private fill_(group: THREE.Group, found: ReadonlyMap<string, THREE.BufferGeometry>): void {
    group.clear();
    const box = new THREE.Box3();
    for (const [item, geometry] of found) {
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, this.unseen_);
      mesh.userData.item = this.world_.items.get(item);
      group.add(mesh);
      box.expandByObject(mesh);
    }
    group.userData.middle = box.getCenter(new THREE.Vector3());
  }

  /** Plugs that came out or went in since: what lights up and what can be picked goes with them */
  private movePlugs_(out: readonly string[]): void {
    const moved = this.hanging_.apply(out);
    for (const key of moved) {
      const group = this.connectors_.get(key);
      const whole = this.pieces_.get(key);
      if (!group || !whole) continue;
      const before = group.children.map((c) => (c as THREE.Mesh).geometry);
      const plug = this.hanging_.pieces(key);
      const found = plug ? connectionPieces(CONNECTIONS[key], markCorners(this.mode_, key), this.world_.items) : whole;
      for (const [item, points] of plug ?? []) {
        found.set(item, new THREE.BufferGeometry().setFromPoints([...pointsIn(found.get(item)), ...points]));
      }
      group.position.set(0, 0, 0);
      this.fill_(group, found);
      this.picker_.setConnector(key, found);
      for (const g of before) if (![...whole.values()].includes(g)) g.dispose();
    }
    if (moved.length > 0) {
      this.moveCords_(out);
      this.highlight(this.lit_);
    }
  }

  /** The cords in the shared wiring end at the plugs that are out, not at their sockets */
  private moveCords_(out: readonly string[]): void {
    const cords = cordsLeft(this.cords_, this.world_.items, new Map(out.map((id) => [id, this.hanging_.lead(id)])));
    this.picker_.setCords(cords);
    for (const [key, found] of cordsByPlug(cords)) {
      const group = this.connectors_.get(key);
      if (!group) continue;
      for (const c of group.children) (c as THREE.Mesh).geometry.dispose();
      this.fill_(group, found);
    }
  }

  pointsOf(part: string): readonly Vec3[] {
    return this.outlines_.get(part) ?? [];
  }

  /** What has to be done again: nothing, the picture, or also finding out what can be picked */
  setState(state: SiteState): 'none' | 'picture' | 'things' {
    this.movePlugs_(state.out);
    const changed = this.faults_.apply(state);
    if (changed === 'none' || changed === 'display') {
      return changed === 'none' ? 'none' : 'picture';
    }
    this.renderer_.shadowMap.needsUpdate = true;
    if (changed === 'light') {
      this.world_.relight(this.renderer_);
      this.renderer_.shadowMap.needsUpdate = true;
    }

    return 'things';
  }

  highlight(parts: string[]): void {
    this.lit_ = parts;
    for (const group of this.connectors_.values()) group.visible = false;
    this.outline_.selectedObjects = parts.flatMap((p): THREE.Object3D[] => {
      const item = this.world_.items.get(p);
      const cords = Object.keys(CORD_ITEMS)
        .filter((name) => CORD_ITEMS[name].plugs.some((key) => cordKey(key) === p))
        .flatMap((name) => this.world_.items.get(name) ?? [])
        .filter((o) => o.visible);
      const group = this.connectors_.get(p);
      if (group) {
        group.visible = true;

        return [...cords, ...group.children.filter((c) => (c.userData.item as THREE.Object3D | undefined)?.visible)];
      }

      return item?.visible ? [...cords, item] : cords;
    });
    this.outline_.enabled = this.outline_.selectedObjects.length > 0;
  }

  resize(width: number, height: number): void {
    if (this.size_[0] !== width || this.size_[1] !== height) {
      this.size_ = [width, height];
      this.fit_();
    }
  }

  /** Fewer pixels on a slow machine; false when it cannot go lower */
  coarser(): boolean {
    if (this.quality_ < 0.55) {
      if (!this.shading_.enabled) {
        return false;
      }
      this.shading_.enabled = false;
    } else {
      this.quality_ *= 0.8;
      this.fit_();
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
    this.lens_.uniforms.px.value.set(1 / (w * ratio), 1 / (h * ratio));
  }

  /** Eyes adapt: darker outside, brighter in the tent. `within` is 0 (outside) to 1 (inside) */
  draw(pose: Pose, within: number, seconds: number): void {
    const c = this.camera_;
    c.position.set(...pose.from);
    c.rotation.set(pose.pitch, pose.yaw, 0);
    c.fov = pose.fov;
    c.aspect = this.size_[0] / this.size_[1];
    c.updateProjectionMatrix();
    for (const group of this.connectors_.values()) {
      if (group.visible)
        group.position
          .copy(c.position)
          .sub(group.userData.middle as THREE.Vector3)
          .setLength(LIFT);
    }
    this.renderer_.toneMappingExposure = OUTSIDE + (INSIDE - OUTSIDE) * within;
    this.world_.setTime(seconds);
    this.composer_.render();
  }

  /** Find out what is in front at every pixel of the picture drawn last */
  look(standing: boolean): void {
    this.picker_.look(this.renderer_, this.camera_, this.size_[0], this.size_[1], standing);
  }

  /** Where each of these targets can be picked in the picture last looked at */
  areas(keys: readonly string[]): Map<string, Area> {
    return this.picker_.areas(keys);
  }

  /** Which of the targets asked for last is seen at a place on the picture (for checks) */
  seen(x: number, y: number): string | null {
    return this.picker_.seen(x, y);
  }

  /** The object in front at a place on the picture (for checks) */
  hit(x: number, y: number): string | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), this.camera_);
    const [first] = ray.intersectObjects(
      [...this.world_.items.values()].filter((o) => o.visible),
      true
    );

    return first?.object.parent?.name ?? null;
  }

  dispose(): void {
    this.hanging_.dispose();
    for (const found of this.pieces_.values()) for (const g of found.values()) g.dispose();
    this.world_.dispose();
    this.picker_.dispose();
    this.composer_.dispose();
    this.renderer_.dispose();
    this.renderer_.forceContextLoss();
    this.canvas.remove();
  }
}
