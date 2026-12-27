import { type GraphicsSettings, PRESETS } from '@app/graphics/graphics-settings';
import { drawWith, sizeShadows, smoothEdges } from '@app/graphics/plain-picture';
import { sharedTextures } from '@app/graphics/shared-textures';
import { ThinOut } from '@app/graphics/thin-out';
import {
  ACESFilmicToneMapping,
  Euler,
  FogExp2,
  HalfFloatType,
  type Material,
  MathUtils,
  Matrix4,
  type MeshStandardMaterial,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PointLight,
  Quaternion,
  Scene,
  Spherical,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { type CctvConditions, cctvConditions } from '../cctv-conditions';
import type { CctvCamera, CctvSite } from '../cctv-sites';
import type { IndoorScene } from '../indoor/indoor-scene';
import { deviceIsFree, LateBuild, Pace, prepare } from '../indoor/prepare';
import { roomLight } from '../indoor/room-light';
import { roomsSiteOf, roomsToYard } from '../indoor/room-plan';
import type { UnitState } from '../indoor/unit-behavior';
import { standAtWindow, windowInPicture } from '../indoor/window-view';
import { PART_CENTER, type PartLabel, type PartView } from '../training/part-views';
import { makeAlike, visibleIn } from './alike';
import { type AntennaJoint, AntennaRig } from './antenna-rig';
import { Birds } from './birds';
import { CAMERA_LOOK } from './camera-look';
import { FallingWeather } from './falling-weather';
import { HubCables } from './hub-cables';
import { isMesh } from './load-model';
import { PassingClouds } from './passing-clouds';
import { addWeathering, type SharedUniforms } from './surface-shaders';
import { thinYard } from './thin-yard';
import { ASSETS, buildYard, loadDish, shadeAll, type Yard } from './yard';

const EXPOSURE = 0.95;
/** Seconds the camera takes to get used to a change of light */
const ADAPTS_S = 1.4;
/** Shadows are redrawn only once a dish has turned this far, degrees */
const SHADOW_STEP_DEG = 0.05;

/** Pictures before the programs of hidden things are built */
const FRAMES_TO_REST = 240;

const WEAR: Readonly<Record<string, Parameters<typeof addWeathering>[2]>> = {
  Galvanized: { runs: 0.3, tone: 0.16, bump: 0.5 },
  Aluminum: { runs: 0.12, tone: 0.1 },
  WhitePaint: { runs: 0.2, tone: 0.06 },
  UnitPaint: { runs: 0.12, tone: 0.05 },
  Reflector: { runs: 0.03, tone: 0.03 },
  FeedWindow: { runs: 0, tone: 0 },
  MotorPaint: { runs: 0.15, tone: 0.06 },
  Steel: { runs: 0.1, tone: 0.06 },
  BowlPaint: { runs: 0.12, tone: 0.05 },
  Concrete: { runs: 0, tone: 0.3, holdsSnow: true },
  RadomeSkin: { runs: 0.26, tone: 0.07 },
};

/**
 * The yard as a camera sees it. Owns its WebGL context: `create` loads everything, `draw` renders one frame, `dispose`
 * gives the memory back. It knows nothing about the game; the monitor passes in the pointing and the weather.
 */
export class CctvScene {
  private readonly scene_ = new Scene();
  private framesToRest_ = FRAMES_TO_REST;
  private rest_: LateBuild | null = null;
  private readonly camera_ = new PerspectiveCamera(50, 16 / 9, 0.1, 2000);
  /** The camera's infrared lamp */
  private readonly lamp_ = new PointLight(0xffffff, 0, 0, 1);
  private readonly fog_ = new FogExp2(0x808080, 0);
  private readonly shared_: SharedUniforms = { wind: { value: 0 }, snow: { value: 0 }, wet: { value: 0 }, ice: { value: 0 } };
  /** The first dish has heaters and its own ice; the rest of the yard follows the weather */
  private readonly dishIce_ = { value: 0 };
  private readonly weather_ = new FallingWeather();
  private readonly passing_ = new PassingClouds();
  private readonly birds_ = new Birds();
  /** Where the camera points when nothing shakes it, and the spot it meters on */
  private readonly aim_ = new Quaternion();
  private readonly metered_ = new Vector3();
  private readonly size_ = new Vector2(1, 1);
  private readonly carried_ = new Matrix4();
  private readonly hidden_: Object3D[] = [];
  private readonly shake_ = new Quaternion();
  private gain_ = 1;
  private readonly look_ = new ShaderPass(CAMERA_LOOK);
  private readonly composer_: EffectComposer;
  private effects_: GraphicsSettings = PRESETS.high;
  private readonly contact_: GTAOPass;
  private yard_: Yard | null = null;
  private rig_: AntennaRig | null = null;
  private cables_: HubCables | null = null;
  private shadowPose_: [number, number] = [Number.NaN, Number.NaN];
  private windMps_ = 0;
  /** The part somebody has walked up to; null while the pole camera has the picture */
  private view_: PartView | null = null;
  private readonly turn_ = { yaw: 0, pitch: 0 };
  /** 1 on arrival, falling to 0 as the last step is taken */
  private approach_ = 0;
  private isDark_ = false;
  /** Two scenes share the renderer, so each keeps its own note that its shadows are out of date */
  private isShadowOld_ = true;
  private conditions_: CctvConditions | null = null;
  private indoor_: IndoorScene | null = null;
  private building_: Promise<IndoorScene> | null = null;
  private readonly pace_ = new Pace();
  private isPreparing_ = false;
  private isInside_ = false;
  /** The view through the shelter's window, drawn by a camera in the yard that stands where the viewer stands */
  private windowPicture_: WebGLRenderTarget | null = null;
  private readonly windowCamera_ = new PerspectiveCamera(54, 1, 0.02, 2000);
  private readonly toYard_: Matrix4 | null;
  private readonly toRooms_ = new Matrix4();
  private camera0_: CctvCamera | null = null;
  private isDisposed_ = false;

  private constructor(
    private readonly renderer_: WebGLRenderer,
    private readonly site_: CctvSite
  ) {
    this.toYard_ = roomsToYard(site_);
    renderer_.shadowMap.enabled = true;
    renderer_.shadowMap.type = PCFShadowMap;
    renderer_.shadowMap.autoUpdate = false;
    renderer_.toneMapping = ACESFilmicToneMapping;
    renderer_.toneMappingExposure = EXPOSURE;
    renderer_.setPixelRatio(1);
    this.scene_.fog = this.fog_;
    this.scene_.add(this.lamp_, this.weather_.object, this.birds_.object);

    this.composer_ = new EffectComposer(renderer_, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }));
    this.composer_.addPass(new RenderPass(this.scene_, this.camera_));
    this.contact_ = new GTAOPass(this.scene_, this.camera_, 1, 1);
    this.contact_.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.4, thickness: 1, scale: 1.1, samples: 12 });
    this.contact_.blendIntensity = 0.85;
    const drawContact = this.contact_.render.bind(this.contact_);
    this.contact_.render = (...args: Parameters<GTAOPass['render']>): void => {
      const shown = (this.yard_?.skipOcclusion ?? []).filter((o) => o.visible);
      for (const o of shown) o.visible = false;
      drawContact(...args);
      for (const o of shown) o.visible = true;
    };
    this.composer_.addPass(this.contact_);
    this.composer_.addPass(new UnrealBloomPass(new Vector2(1, 1), 0.07, 0.5, 2.4));
    this.composer_.addPass(new OutputPass());
    this.composer_.addPass(this.look_);
  }

  /** Rejects without hardware 3D, which stalls the simulation, unless the player has chosen to go on slowly */
  static async create(canvas: HTMLCanvasElement, site: CctvSite, isSlowAccepted = false): Promise<CctvScene> {
    const view = new CctvScene(new WebGLRenderer({ canvas, failIfMajorPerformanceCaveat: !isSlowAccepted }), site);
    try {
      await view.load_(site);
    } catch (error) {
      view.dispose();
      throw error;
    }

    return view;
  }

  /** Builds the rooms a little at a time before anybody goes in. Does not reject: the visit will try again and tell. */
  async prepareRooms(): Promise<void> {
    if (!this.site_.rooms || !this.toYard_) return;
    this.isPreparing_ = true;
    await this.buildRooms_().catch(() => null);
    this.isPreparing_ = false;
  }

  /** The browser is held up now and then, which says nothing about how fast it draws */
  get isPreparing(): boolean {
    return this.isPreparing_;
  }

  private buildRooms_(): Promise<IndoorScene> {
    const build = async (): Promise<IndoorScene> => {
      const { IndoorScene: Rooms } = await import('../indoor/indoor-scene');
      const station = roomsSiteOf(this.site_);
      if (!station) throw new Error('this station has no rooms');
      const rooms = await Rooms.create(this.renderer_, `${ASSETS}${station.assets.replace(/^cctv\//u, '')}`, this.pace_, station);
      if (this.isDisposed_) {
        rooms.dispose();
        throw new Error('the monitor was closed');
      }

      return rooms;
    };
    this.building_ ??= build().catch((error: unknown) => {
      this.building_ = null;
      throw error;
    });

    return this.building_;
  }

  /** Go into the shelter. A visit before the rooms are ready waits for them; rejects when they are not there. */
  async enter(): Promise<IndoorScene> {
    if (!this.site_.rooms || !this.toYard_) throw new Error('this station has no rooms');
    this.pace_.isHurried = true;
    this.indoor_ = await this.buildRooms_();
    this.isInside_ = true;
    if (this.yard_?.setWindowView(true)) this.isShadowOld_ = true;
    this.windowPicture_ ??= new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
    this.indoor_.resize(this.size_.x, this.size_.y);
    smoothEdges(this.windowPicture_, this.effects_.edges);
    this.indoor_.setEffects(this.effects_);
    this.windowPicture_.setSize(this.size_.x, this.size_.y);
    this.gain_ = this.isDark_ ? 1.3 : 1;
    this.light_();

    return this.indoor_;
  }

  /** Before the first picture of a visit, when the readings are set and the page can still wait */
  async getReady(): Promise<void> {
    if (!this.indoor_ || !this.windowPicture_) return;
    await prepare(this.renderer_, visibleIn(this.scene_), this.windowCamera_, this.scene_, this.windowPicture_, this.pace_);
    await this.indoor_.getReady(this.pace_);
    await deviceIsFree(this.renderer_);
    if (this.size_.x > 2) this.drawWindow_(this.indoor_, 0);
    await deviceIsFree(this.renderer_);
  }

  /** Back to the camera on the pole. The rooms stay loaded for the next visit. */
  leave(): void {
    if (!this.isInside_) return;
    this.isInside_ = false;
    if (this.yard_?.setWindowView(false)) this.isShadowOld_ = true;
    if (this.yard_?.annex) this.yard_.annex.pane.visible = true;
    this.light_();
  }

  /** What the equipment in the rooms shows */
  setRooms(states: Readonly<Record<string, UnitState>>, clockMs: number): void {
    this.indoor_?.setStates(states, clockMs);
  }

  /** Walk up to a part, or give the picture back to the pole camera with null */
  inspect(view: PartView | null, isStill = false): void {
    this.view_ = view;
    this.turn_.yaw = this.turn_.pitch = 0;
    this.approach_ = isStill || view?.near ? 0 : 1;
    this.look_.enabled = !view;
    this.gain_ = 1;
    for (const o of this.hidden_) o.visible = view?.isInHub === true;
    this.camera_.near = view?.near ?? 0.1;
    this.frame_();
    if (!view && this.camera0_) this.setCamera(this.camera0_);
    this.light_();
  }

  /** Lean to one side to see round the part, in radians */
  lean(yaw: number, pitch: number): void {
    if (!this.view_ || this.view_.near) return;
    this.turn_.yaw = MathUtils.clamp(this.turn_.yaw + yaw, -0.6, 0.6);
    this.turn_.pitch = MathUtils.clamp(this.turn_.pitch + pitch, -0.35, 0.35);
  }

  /** Where the labels' points are in the picture: 0 to 1 from the left and from the top */
  locate(labels: readonly PartLabel[]): { x: number; y: number }[] {
    const p = new Vector3();

    return labels.map(({ at, on }) => {
      p.set(...at)
        .applyMatrix4(this.carrier_(on ?? this.view_?.on))
        .project(this.camera_);
      return { x: p.x / 2 + 0.5, y: 0.5 - p.y / 2 };
    });
  }

  private carrier_(joint: AntennaJoint | undefined): Matrix4 {
    return joint && this.rig_ ? this.rig_.carry(joint, this.carried_) : this.carried_.identity();
  }

  /** The viewer rides with the joint that carries the part, so the part stays in view while the antenna moves */
  private stand_(view: PartView, dt: number): void {
    this.approach_ *= Math.exp(-dt / 0.45);
    const carried = this.carrier_(view.on);
    const to = new Vector3(...view.to);
    const back = new Vector3(...view.from).sub(to).multiplyScalar(1 + 0.16 * this.approach_);
    const reach = new Spherical().setFromVector3(back);
    reach.theta += this.turn_.yaw;
    reach.phi = MathUtils.clamp(reach.phi - this.turn_.pitch, 0.1, 3.04);
    this.camera_.position.setFromSpherical(reach).add(to).applyMatrix4(carried);
    this.camera_.up.set(0, 1, 0).transformDirection(carried);
    this.camera_.lookAt(to.applyMatrix4(carried));
    this.camera_.up.set(0, 1, 0);
    this.camera_.position.y = Math.max(this.camera_.position.y, 0.1);
    this.metered_.copy(to);
    this.camera_.updateMatrixWorld();
    // The work light is held high and to the right, so shapes keep their shadows
    this.lamp_.position.set(0.5, 0.45, 0.1).applyQuaternion(this.camera_.quaternion).add(this.camera_.position);
    if (view.isInHub) this.lamp_.position.lerp(to, 0.55);
  }

  private light_(): void {
    this.lamp_.color.set(this.view_ ? 0xfff0dc : 0xffffff);
    if (this.isInside_) this.lamp_.intensity = 0;
    else if (!this.view_) this.lamp_.intensity = this.isDark_ ? 34 : 0;
    else if (this.view_.isInHub) this.lamp_.intensity = 2.2;
    else this.lamp_.intensity = this.isDark_ ? 7 : 0.8;
  }

  /** The words stand left of and below the part, so the part is moved off center to make room */
  private frame_(): void {
    const { x, y } = this.size_;
    if (this.view_) this.camera_.setViewOffset(x, y, -x * PART_CENTER.x, y * PART_CENTER.y, x, y);
    else this.camera_.clearViewOffset();
    this.camera_.fov = this.view_?.fov ?? this.camera0_?.fov ?? this.camera_.fov;
    this.camera_.updateProjectionMatrix();
  }

  private async load_(site: CctvSite): Promise<void> {
    const [yard, ...models] = await Promise.all([buildYard(this.scene_, this.renderer_, site, this.shared_, this.passing_), ...site.dishes.map(loadDish)]);
    this.yard_ = yard;
    models.forEach(({ model, units }, i) => {
      const dish = site.dishes[i];
      model.position.set(dish.east, 0, -dish.north);
      // The dish under the radome is not in the game's model, so there is nothing to pose
      const rig = model.getObjectByName('Azimuth') ? new AntennaRig(model) : null;
      for (const { object, on } of units) rig?.addTo(on, object);
      this.dress_(model, i === 0 ? { ...this.shared_, ice: this.dishIce_ } : this.shared_);
      shadeAll(model, this.passing_, this.shared_);
      this.scene_.add(model);
      if (!rig) return;
      rig.setPose(dish.azimuth, dish.elevation, dish.polarization);
      if (i !== 0) return;
      this.rig_ = rig;
      // The hub is shut, so its inside is drawn only for somebody who looks in
      const materials = new Map<string, Material>();
      model.traverse((o) => {
        if (/^Hub(Room|Feed)Mesh$/u.test(o.name)) this.hidden_.push(o);
        if (isMesh(o)) for (const m of [o.material].flat()) materials.set(m.name, m);
      });
      if (this.hidden_.length === 0) return;
      this.cables_ = new HubCables(materials);
      this.cables_.setPolarization(dish.polarization);
      rig.addTo('Elevation', this.cables_.object);
      this.hidden_.push(this.cables_.object);
    });
    await yard.sky.getReady(this.pace_);
    await ThinOut.ready;
    // Shaders depend on the sky's reflections and on the target they draw to. Prepared without either, every one of them
    // would be built a second time in the first frame, which holds up the whole game for seconds.
    this.setConditions(cctvConditions(site, Date.UTC(2026, 5, 21, 12), [], 0), 0);
    this.renderer_.setRenderTarget(this.composer_.readBuffer);
    for (const o of this.hidden_) o.visible = false;
    makeAlike(this.scene_, { isYard: true });
    thinYard(this.scene_);
    const isReady = this.renderer_.compileAsync(visibleIn(this.scene_), this.camera_, this.scene_);
    this.renderer_.setRenderTarget(null);
    await isReady;
  }

  private dress_(model: Object3D, shared: SharedUniforms): void {
    const done = new Set<Material>();
    model.traverse((o) => {
      if (!isMesh(o)) return;
      o.castShadow = o.receiveShadow = true;
      const material = o.material as MeshStandardMaterial;
      if (done.has(material)) return;
      done.add(material);
      for (const map of [material.map, material.roughnessMap]) if (map) map.anisotropy = 8;
      const wear = WEAR[material.name];
      if (wear) addWeathering(material, shared, wear);
      // The feed and struts sit in a white bowl that throws light back on their shaded sides. Image lighting misses it.
      if (material.name === 'BowlPaint') material.envMapIntensity = 1.15;
    });
  }

  setPose(azimuthDeg: number, elevationDeg: number, polarizationDeg: number): void {
    this.rig_?.setPose(azimuthDeg, elevationDeg, polarizationDeg);
    if (this.view_?.isInHub) this.cables_?.setPolarization(polarizationDeg);
    const [az, el] = this.shadowPose_;
    if (Math.abs(az - azimuthDeg) < SHADOW_STEP_DEG && Math.abs(el - elevationDeg) < SHADOW_STEP_DEG) return;
    this.shadowPose_ = [azimuthDeg, elevationDeg];
    this.isShadowOld_ = true;
  }

  setCamera(camera: CctvCamera): void {
    this.camera0_ = camera;
    if (this.view_) return;
    const { from, to, fov } = camera;
    this.camera_.position.set(...from);
    this.camera_.fov = fov;
    this.camera_.updateProjectionMatrix();
    this.camera_.lookAt(...to);
    this.lamp_.position.copy(this.camera_.position);
    this.aim_.copy(this.camera_.quaternion);
    this.metered_.set(...to);
    // Each camera has its own dirt, and starts too bright until it has metered the picture
    this.look_.uniforms.lens.value = 1 + ((Math.abs(from[0] * 7.3 + from[2] * 3.1) * 10) % 9);
    this.gain_ = 1.5;
  }

  /** `dishIce` is 0 to 1: how much ice the game says is on the first dish */
  setConditions(c: CctvConditions, dishIce: number): void {
    if (!this.yard_) return;
    this.conditions_ = c;
    const { sun, sky, buriedBySnow } = this.yard_;
    const { direct } = sky.atmosphere;
    const { air } = sky;
    if (sky.update(c)) {
      this.scene_.environment = sky.environment;
      sun.color.setRGB(direct.x, direct.y, direct.z);
      sun.position.copy(sky.source).multiplyScalar(110).add(sun.target.position);
      this.isShadowOld_ = true;
    }
    sun.intensity = (1 - 0.96 * c.overcast) * (1 - c.fog);
    if (this.yard_.setHour(c.hour)) this.isShadowOld_ = true;
    this.passing_.set(c.clouds, c.overcast);
    this.yard_.setLamps(c.areLampsOn || c.overcast * c.fog > 0.75);
    this.isDark_ = c.isInfrared;
    this.light_();
    this.fog_.density = c.fog * 0.045 + c.intensity * 0.0025;
    // After dark the yard lamps light the fog from inside
    this.fog_.color.setRGB(air.x * 0.92, air.y * 0.95, air.z * 0.98).addScalar(c.isInfrared ? 0.03 : 0);
    this.shared_.snow.value = c.snowCover;
    this.shared_.wet.value = c.wet;
    this.shared_.ice.value = c.ice * 0.6;
    this.dishIce_.value = dishIce;
    for (const o of buriedBySnow) o.visible = c.snowCover < 0.5;
    this.weather_.set(c.precipitation, c.intensity, c.windMps, c.isInfrared ? 0.5 : Math.min(1.1, (air.x + air.y + air.z) * 0.45));
    this.windMps_ = c.windMps;
    const isDry = c.intensity === 0;
    this.birds_.set(!c.isInfrared && isDry && c.fog < 0.4 && c.windMps < 15, Math.min(1, air.y));
    const { uniforms } = this.look_;
    uniforms.mono.value = c.isInfrared ? 1 : 0;
    uniforms.rain.value = c.precipitation === 'snow' ? 0 : Math.min(1, c.intensity * 1.2);
    uniforms.insects.value = c.isInfrared && isDry && c.snowCover === 0 && c.windMps < 8 ? 0.5 : 0;
    // Dirt on the dome shows when the sun shines on it from in front
    const ahead = new Vector3(0, 0, -1).applyQuaternion(this.aim_).dot(sky.source);
    uniforms.glare.value = c.isInfrared ? 0 : Math.max(0, ahead) ** 2 * (1 - c.overcast) * (1 - c.fog);
  }

  /** Contact shading is the costliest pass, so a slow computer first goes without that */
  setEffects(effects: GraphicsSettings): void {
    this.effects_ = effects;
    this.contact_.enabled = effects.contactShading;
    drawWith(this.composer_, effects);
    if (this.windowPicture_) smoothEdges(this.windowPicture_, effects.edges);
    if (sizeShadows(this.renderer_, this.scene_, effects.shadows)) this.isShadowOld_ = true;
    this.indoor_?.setEffects(effects);
  }

  /** Picture size in real pixels */
  resize(width: number, height: number): void {
    this.renderer_.setSize(width, height, false);
    this.composer_.setSize(width, height);
    this.camera_.aspect = width / height;
    this.size_.set(width, height);
    if (this.isInside_) {
      this.indoor_?.resize(width, height);
      this.windowPicture_?.setSize(width, height);
    }
    this.frame_();
    this.look_.uniforms.size.value.set(Math.min(width, 960), Math.min(height, 540));
  }

  /** What is hidden or out of season gets its programs here, when the first pictures are long out and nobody waits */
  private buildRest_(): void {
    if (this.framesToRest_ > 0 && --this.framesToRest_ === 0) this.rest_ = new LateBuild(this.renderer_, this.scene_);
    if (this.rest_ && !this.rest_.next(this.camera_, this.composer_.readBuffer)) this.rest_ = null;
  }

  draw(dt: number): void {
    if (this.isDisposed_) return;
    this.buildRest_();
    // Leaves always stir a little, and more in a wind
    this.shared_.wind.value += dt * (0.8 + this.windMps_ * 0.18);
    this.look_.uniforms.time.value = (this.look_.uniforms.time.value + dt) % 1000;
    this.yard_?.sky.tick(dt);
    this.yard_?.tick(dt);
    this.birds_.tick(dt);
    this.passing_.tick(dt, this.windMps_);
    this.meter_(dt);
    if (this.isInside_ && this.indoor_) {
      this.drawInside_(this.indoor_, dt);
      return;
    }
    this.renderer_.shadowMap.needsUpdate = this.isShadowOld_;
    this.isShadowOld_ = false;
    if (this.view_) this.stand_(this.view_, dt);
    else this.sway_();
    this.weather_.tick(dt, this.camera_, this.renderer_.domElement.height, this.camera_.fov);
    this.composer_.render(dt);
  }

  private drawInside_(rooms: IndoorScene, dt: number): void {
    if (this.drawWindow_(rooms, dt)) rooms.draw(dt);
  }

  /** The light in the rooms and what their window shows. False while there is nothing to show them by. */
  private drawWindow_(rooms: IndoorScene, dt: number): boolean {
    const c = this.conditions_;
    if (!this.yard_ || !this.toYard_ || !this.windowPicture_ || !c) return false;
    const { sky, annex } = this.yard_;
    const { air, source, atmosphere } = sky;
    const open = 1 - this.passing_.shade(this.toYard_.elements[12], this.toYard_.elements[14]);
    const light = roomLight(c, { sky: air.toArray(), direct: atmosphere.direct.toArray(), height: source.y }, open);
    rooms.setLight(light, source.clone().transformDirection(this.toRooms_.copy(this.toYard_).invert()), c.precipitation === 'snow' ? 0 : c.intensity);
    rooms.tick(dt);
    const { x: width, y: height } = this.size_;
    const seen = windowInPicture(rooms.camera, width, height);
    if (seen) {
      standAtWindow(this.windowCamera_, rooms.camera, this.toYard_);
      this.weather_.tick(dt, this.windowCamera_, height, this.windowCamera_.fov);
      if (annex) annex.pane.visible = false;
      const picture = this.windowPicture_;
      picture.scissorTest = true;
      picture.scissor.set(seen.x, seen.y, seen.width, seen.height);
      this.renderer_.shadowMap.needsUpdate = this.isShadowOld_;
      this.isShadowOld_ = false;
      this.renderer_.setRenderTarget(picture);
      this.renderer_.render(this.scene_, this.windowCamera_);
      this.renderer_.setRenderTarget(null);
      rooms.pane.set(picture.texture, this.renderer_.toneMappingExposure, width, height, seen);
    }

    return true;
  }

  /** The camera opens up when a cloud covers the sun, always a moment late */
  private meter_(dt: number): void {
    const wanted = this.view_?.isInHub ? 1 : this.isDark_ ? 1.3 : 0.93 + 0.42 * this.passing_.shade(this.metered_.x, this.metered_.z);
    this.gain_ += (wanted - this.gain_) * (1 - Math.exp(-dt / ADAPTS_S));
    this.renderer_.toneMappingExposure = EXPOSURE * this.gain_;
  }

  /** Wind works on the camera's pole */
  private sway_(): void {
    const t = this.look_.uniforms.time.value as number;
    const reach = 0.00002 * Math.min(25, this.windMps_) ** 1.8 * (0.6 + 0.4 * Math.sin(t * 0.43));
    this.shake_.setFromEuler(new Euler(reach * Math.sin(t * 7.9) * 0.5, reach * (Math.sin(t * 6.1) + 0.5 * Math.sin(t * 11.3)), 0));
    this.camera_.quaternion.copy(this.aim_).multiply(this.shake_);
  }

  /** `isContextKept`: the canvas has lost its context already, and waits for a new one */
  dispose(isContextKept = false): void {
    if (this.isDisposed_) return;
    this.isDisposed_ = true;
    this.pace_.isStopped = true;
    const shared = sharedTextures(this.renderer_, this.indoor_ ? [this.scene_, this.indoor_.scene] : [this.scene_]);
    this.indoor_?.dispose();
    this.windowPicture_?.dispose();
    this.scene_.traverse((o) => {
      const { geometry, material } = o as Partial<{ geometry: { dispose(): void }; material: Material | Material[] }>;
      geometry?.dispose();
      for (const m of [material ?? []].flat()) {
        for (const value of Object.values(m)) if (value instanceof Texture) value.dispose();
        m.dispose();
      }
    });
    this.yard_?.sun.shadow.map?.dispose();
    this.yard_?.sky.dispose();
    this.passing_.dispose();
    for (const pass of this.composer_.passes) pass.dispose();
    this.composer_.dispose();
    for (const table of shared) table.dispose();
    this.renderer_.dispose();
    if (!isContextKept) this.renderer_.forceContextLoss();
  }
}
