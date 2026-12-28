import type { GraphicsSettings } from '@app/graphics/graphics-settings';
import { drawWith, sizeShadows } from '@app/graphics/plain-picture';
import { prepareBoards } from '@app/site3d/held/held-board';
/**
 * @file scene - Draws the 3D site: renderer, camera walks, contact shading, bloom and the highlight outline
 * @description Loaded on demand (it brings three.js with it). Everything else talks to it through Site3dStage.
 */

import { preparePasses } from '@app/cctv/indoor/prepare';
import { acceptsSlowGraphics, isUsable } from '@app/graphics/graphics-check';
import { PictureSize } from '@app/graphics/picture-size';
import type { Studio } from '@app/site3d/held/board-picture';
import type { Pose } from '@app/site3d/interaction/camera';
import { Outline, outlinePoints } from '@app/site3d/interaction/outline';
import type { Area } from '@app/site3d/interaction/pick-areas';
import { type Layer, Picker } from '@app/site3d/interaction/picker';
import type { Vec3 } from '@app/site3d/interaction/projection';
import type { SceneChange, StageScene } from '@app/site3d/interaction/stage';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { campMoves, placedHangs } from './camp-places';
import { CONNECTIONS, CORD_ITEMS, type CordPiece, connectionPieces, cordPieces, cordsByPlug, cordsLeft, kitConnections, trianglesOf } from './connectors';
import { FaultView } from './faults';
import { GroundConnections } from './ground-connections';
import HANGING from './hanging.json';
import { HangingPlugs } from './hanging-plugs';
import { doorSheet, indoors, markCorners, viewPose } from './overlay';
import { PICK_RULES, type SitePiece } from './pick-rules';
import { siteSky } from './site-sky';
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

/** The contrast and the darker corners of `CAMERA`, for a picture without its pass */
const GRADE = `if(uGrade>.5){ vec3 c=gl_FragColor.rgb; vec2 d=vUv-.5;
  c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,.94); c=mix(c,c*c*(3.-2.*c),.36); gl_FragColor.rgb=c*(1.-.46*dot(d,d)); }`;

/** Exposure */
const OUTSIDE = 1.5;
const INSIDE = 3.9;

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

const pointsIn = (g?: THREE.BufferGeometry): THREE.Vector3[] => (g ? trianglesOf(g).flat() : []);

type Pieces = ReadonlyMap<string, THREE.BufferGeometry>;

/** The pieces of one connection by model: a plug wins from its cord, and a cord from the model it is part of */
const plugLayer = (connector: string, found: Pieces): Layer<SitePiece> => ({ above: 2, pieces: [...found].map(([item, geometry]) => ({ piece: { item, connector }, geometry })) });
const cordLayer = (cords: readonly CordPiece[]): Layer<SitePiece> => ({
  above: 1,
  owned: true,
  pieces: cords.map(({ item, geometry, plugs, things }) => ({ piece: { item, cord: { plugs, things } }, geometry })),
});
const doorLayer = (door: readonly Vec3[]): Layer<SitePiece> => ({
  above: 0,
  owned: true,
  standing: true,
  pieces: [{ piece: { item: 'door' }, geometry: new THREE.BufferGeometry().setFromPoints([0, 1, 2, 2, 1, 3].map((i) => new THREE.Vector3(...door[i]))) }],
});

export class SiteScene implements StageScene<SiteState> {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer_: THREE.WebGLRenderer;
  private readonly camera_ = new THREE.PerspectiveCamera(50, 1.6, 0.04, 1500);
  private readonly composer_: EffectComposer;
  private readonly shading_: ContactShading;
  private readonly outline_: Outline;
  private readonly lens_ = new ShaderPass(CAMERA);
  private readonly grade_ = { value: 0 };
  private readonly outlines_ = new Map<string, Vec3[]>();
  private readonly faults_: FaultView;
  private readonly picker_: Picker<SitePiece>;
  private readonly hanging_: HangingPlugs;
  /** The pieces of every connection while its plug is in */
  private readonly pieces_ = new Map<string, Map<string, THREE.BufferGeometry>>();
  /** The cords in the shared wiring while every plug is in */
  private readonly cords_: CordPiece[];
  private readonly size_: PictureSize;

  private constructor(
    renderer: THREE.WebGLRenderer,
    private readonly world_: World,
    private readonly mode_: SiteMode3d
  ) {
    this.renderer_ = renderer;
    this.canvas = renderer.domElement;
    this.camera_.rotation.order = 'YXZ';
    this.composer_ = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.size_ = new PictureSize(this.renderer_, this.composer_);
    this.shading_ = new ContactShading(world_.scene, this.camera_, 4, 4);
    this.shading_.skip = world_.skipOcclusion;
    this.shading_.updateGtaoMaterial({ radius: 0.4, distanceExponent: 1.3, thickness: 1, scale: 1.15, samples: 16 });
    this.shading_.blendIntensity = 0.95;
    this.outline_ = new Outline(world_.scene, this.camera_, { item: (key) => world_.items.get(key), also: (key) => this.cordItems_(key), ignore: () => this.faults_.added });
    const output = new OutputPass();
    // The pass finds these out only when it draws, and would build its shader then
    output.material.defines = { SRGB_TRANSFER: '', AGX_TONE_MAPPING: '' };
    output.uniforms.uGrade = this.grade_;
    output.material.fragmentShader = output.material.fragmentShader.replace('varying vec2 vUv;', 'varying vec2 vUv; uniform float uGrade;').replace(/\}\s*$/u, `${GRADE} }`);
    for (const pass of [
      new RenderPass(world_.scene, this.camera_),
      this.shading_,
      new UnrealBloomPass(new THREE.Vector2(4, 4), 0.09, 0.5, 2.2),
      this.outline_.pass,
      output,
      this.lens_,
    ]) {
      this.composer_.addPass(pass);
    }
    this.hanging_ = new HangingPlugs(world_.items, mode_ === 'camp' ? placedHangs(campMoves, HANGING.camp) : HANGING.post);
    this.faults_ = new FaultView(world_, mode_, (id, at) => this.hanging_.moved(id, at));
    for (const [key, connection] of Object.entries({ ...CONNECTIONS, ...kitConnections(mode_) })) {
      const corners = markCorners(mode_, key);
      if (corners.length > 0) this.pieces_.set(key, connectionPieces(connection, corners, world_.items));
    }
    this.cords_ = cordPieces((key) => markCorners(mode_, key), world_.items);
    if (mode_ === 'post') this.ground_ = new GroundConnections(world_);
    this.picker_ = new Picker(world_.scene, world_.items, PICK_RULES, world_.skipOcclusion);
    this.picker_.setLayer('cords', cordLayer(this.cords_));
    for (const [key, found] of this.pieces_) this.picker_.setLayer(key, plugLayer(key, found));
    if (mode_ === 'camp') this.picker_.setLayer('door', doorLayer(doorSheet()));
    // Every connection as a thing of its own that only the highlight can see
    for (const [key, found] of [...this.pieces_, ...cordsByPlug(this.cords_)]) this.shading_.skip.push(this.light_(key, found));
  }

  /** Null without real 3D hardware, unless the player chose slow 3D (the painted site is used instead) */
  static async create(mode: SiteMode3d, layout: unknown, state: SiteState, step: (phase: string) => void = () => undefined): Promise<SiteScene | null> {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !acceptsSlowGraphics() });
    if (!isUsable(context)) {
      return null;
    }
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.AgXToneMapping;
    try {
      const world = await buildWorld(mode, layout as SceneLayout, renderer, mode === 'camp' ? campMoves : undefined);
      step('shaders');
      const scene = new SiteScene(renderer, world, mode);
      await scene.prepare_(state);
      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      for (const place of mode === 'camp' ? (['inside', 'outside'] as const) : (['forward'] as const)) await scene.prepareBoard_(viewPose(place, aspect));

      return scene;
    } catch (error) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw error;
    }
  }

  /** Builds the shaders side by side, in the background, before anything draws and asks for them one by one */
  private async prepare_(state: SiteState): Promise<void> {
    const { passes, renderTarget1 } = this.composer_;
    const things = (): Promise<unknown> => {
      // They depend on where they draw to
      this.renderer_.setRenderTarget(renderTarget1);
      const done = this.renderer_.compileAsync(this.world_.scene, this.camera_);
      this.renderer_.setRenderTarget(null);

      return done;
    };
    // Without the lens the pass before it is the one that draws to the screen
    const built = [things(), preparePasses(this.renderer_, passes.slice(0, -1), this.camera_, renderTarget1), preparePasses(this.renderer_, passes.slice(-2), this.camera_, null)];
    // Meanwhile. It takes the things as they are with every plug in.
    for (const [name, item] of this.world_.items) this.outlines_.set(name, outlinePoints(item));
    this.applyState_(state);
    await Promise.all([...built, things()]); // the state brings things of its own: snow, dirt, nets
    this.world_.relight(this.renderer_);
    this.renderer_.shadowMap.needsUpdate = true;
  }

  /** Photograph the clipboard in the light of a place, before the first picture of the scene */
  private async prepareBoard_(pose: Pose): Promise<void> {
    const studio = this.studio(pose);
    // Everything is lit through the shadow maps, and the graphics driver refuses to draw while there are none yet
    if (this.renderer_.shadowMap.needsUpdate) {
      this.renderer_.setRenderTarget(this.composer_.renderTarget1);
      this.renderer_.render(this.world_.scene, this.camera_);
      this.renderer_.setRenderTarget(null);
    }
    this.expose_(studio.surroundings ? 1 : 0);
    await prepareBoards([studio]);
  }

  private expose_(within: number): void {
    this.renderer_.toneMappingExposure = OUTSIDE + (INSIDE - OUTSIDE) * Math.max(within, this.world_.eyes());
  }

  private light_(key: string, found: Pieces): THREE.Group {
    return this.outline_.setShapes(
      key,
      [...found].map(([item, geometry]) => ({ geometry, item: this.world_.items.get(item) }))
    );
  }

  /** The cords of a plug that are models of their own */
  private cordItems_(key: string): THREE.Object3D[] {
    return Object.keys(CORD_ITEMS)
      .filter((name) => CORD_ITEMS[name].plugs.some((plug) => cordKey(plug) === key))
      .flatMap((name) => this.world_.items.get(name) ?? []);
  }

  /** Plugs that came out or went in since: what lights up and what can be picked goes with them */
  private movePlugs_(out: readonly string[]): void {
    const moved = this.hanging_.apply(out);
    for (const key of moved) {
      const whole = this.pieces_.get(key);
      if (!whole) continue;
      const before = this.outline_.shapesOf(key);
      const plug = this.hanging_.pieces(key);
      const found = plug ? connectionPieces(CONNECTIONS[key], markCorners(this.mode_, key), this.world_.items) : whole;
      for (const [item, points] of plug ?? []) {
        found.set(item, new THREE.BufferGeometry().setFromPoints([...pointsIn(found.get(item)), ...points]));
      }
      this.light_(key, found);
      this.picker_.setLayer(key, plugLayer(key, found));
      for (const g of before) if (![...whole.values()].includes(g)) g.dispose();
    }
    if (moved.length > 0) {
      this.moveCords_(out);
    }
  }

  /** The cords in the shared wiring end at the plugs that are out, not at their sockets */
  private moveCords_(out: readonly string[]): void {
    const cords = cordsLeft(this.cords_, this.world_.items, new Map(out.map((id) => [id, this.hanging_.lead(id)])));
    this.picker_.setLayer('cords', cordLayer(cords));
    for (const [key, found] of cordsByPlug(cords)) {
      if (!this.outline_.has(key)) continue;
      for (const g of this.outline_.shapesOf(key)) g.dispose();
      this.light_(key, found);
    }
  }

  softenOutline(isSoft: boolean): void {
    this.outline_.soften(isSoft);
  }

  pointsOf(part: string): readonly Vec3[] {
    return this.outlines_.get(part) ?? [];
  }

  private skyBlocked_?: ReturnType<typeof siteSky>;

  skyBlocked(az: number, el: number): boolean {
    const { items, layout, forest } = this.world_;
    const dish = items.get('skylink-dish');
    if (!dish?.visible) return false;
    if (!this.skyBlocked_) {
      const center = new THREE.Box3().setFromObject(dish).getCenter(new THREE.Vector3());
      this.skyBlocked_ = siteSky(center, layout.heading, [...forest, ...[...items.values()].filter((o) => o !== dish)]);
    }
    return this.skyBlocked_(az, el);
  }

  private readonly ground_?: GroundConnections;

  private applyState_(state: SiteState): ReturnType<FaultView['apply']> {
    this.movePlugs_(state.out);
    const changed = this.faults_.apply(state);
    if (changed === 'picture' || changed === 'light') this.skyBlocked_ = undefined;
    if (changed === 'picture' || changed === 'light') this.ground_?.show(state.groundFastened);
    this.outline_.again();

    return changed;
  }

  setState(state: SiteState): SceneChange {
    const changed = this.applyState_(state);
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

  highlight(parts: readonly string[]): void {
    this.outline_.light(parts);
  }

  resize(width: number, height: number): void {
    this.size_.resize(width, height);
  }

  setQuality(settings: GraphicsSettings): void {
    this.size_.rescale(settings);
    this.shading_.enabled = settings.contactShading;
    drawWith(this.composer_, settings);
    this.lens_.enabled = settings.extras;
    this.grade_.value = this.world_.sky.bare.value = Number(!settings.extras);
    this.world_.sky.simple.value = Number(!settings.fullLight);
    this.world_.setReach(settings.detail);
    sizeShadows(this.renderer_, this.world_.scene, settings.shadows);
  }

  /** Eyes adapt: darker outside, brighter in the tent. `within` is 0 (outside) to 1 (inside) */
  draw(pose: Pose, within: number, seconds: number): void {
    const { width, height } = this.size_;
    if (this.size_.fit()) this.lens_.uniforms.px.value.set(1 / (width * this.size_.ratio), 1 / (height * this.size_.ratio));
    const c = this.camera_;
    c.position.set(...pose.from);
    c.rotation.set(pose.pitch, pose.yaw, 0);
    c.fov = pose.fov;
    c.aspect = width / height;
    c.updateProjectionMatrix();
    this.outline_.follow(c);
    this.expose_(within);
    this.world_.setTime(seconds);
    this.world_.lookFrom(c.position);
    this.composer_.render();
  }

  /** What this place lends to draw something held in front of the eye */
  studio(pose: Pose): Studio & { key: string } {
    const isIndoors = this.mode_ === 'camp' && indoors(pose.from);

    return { renderer: this.renderer_, scene: this.world_.scene, pose, surroundings: isIndoors ? this.world_.indoorLight() : null, key: `${this.mode_}-${isIndoors}` };
  }

  /** Find out what is in front at every pixel of the picture drawn last */
  look(standing: boolean): Promise<void> {
    return this.picker_.look(this.renderer_, this.camera_, this.size_.width, this.size_.height, standing);
  }

  /** Where each of these targets can be picked in the picture last looked at */
  areas(keys: readonly string[]): Map<string, Area> {
    return this.picker_.areas(keys);
  }

  /** Which of the targets asked for last is seen at a place on the picture (for checks) */
  seen(x: number, y: number): string | null {
    return this.picker_.seen(x, y)?.replace(cordKey(''), '') ?? null;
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
