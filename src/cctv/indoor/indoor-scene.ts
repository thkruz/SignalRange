import type { GraphicsSettings } from '@app/graphics/graphics-settings';
import { LightShapes } from '@app/graphics/light-shapes';
import { drawWith, drawWithout, sizeShadows } from '@app/graphics/plain-picture';
import { firstMet } from '@app/site3d/cables/blocker';
import { type CableName, cableName } from '@app/site3d/cables/cable-names';
import catalogFile from '@app/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, RoomShape } from '@app/site3d/layout/site-layout';
import type { StationSite } from '@app/site3d/sites';
import {
  BoxGeometry,
  Color,
  DirectionalLight,
  HalfFloatType,
  HemisphereLight,
  type Material,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Raycaster,
  RectAreaLight,
  Scene,
  SpotLight,
  Texture,
  Vector2,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { makeAlike } from '../scene/alike';
import { stationClock } from './draw';
import { FilmPass } from './film';
import { type Furnished, furnish } from './furnish';
import { unitName } from './lamp-words';
import { type BakedUniforms, type RoomUniforms, roomUniforms } from './materials';
import { deviceIsFree, type Pace, prepare, preparePasses } from './prepare';
import type { RoomLight } from './room-light';
import { EQUIPMENT_ROOM, OPS_ROOM, ROOM_DOOR, SITE } from './room-plan';
import { moveNoise, ScreenLight } from './screen-light';
import { SteadyPass } from './steady-pass';
import type { UnitState } from './unit-behavior';
import { Walk } from './walk';
import { WindowPane } from './window-pane';
import { GLASS } from './window-view';

/** Reflections are taken again when the light has changed by this part, and no more often than this */
const NEW_LIGHT = 0.2;
const REFLECTIONS_EVERY_S = 4;
const REACH_OF_SUN = 9;

/** Light from all around where no lamp shines, for the things that have no light in a picture */
const SKY = 2.6;

/** Behind this line, one stands at the backs of the racks */
const BEHIND_RACKS = -0.8;

/** Strength of the lamps over an even fill, and where the light that the room throws back is measured. The latter agree with a path traced picture. */
const LAMPS = {
  filled: { ceiling: 11, rack: 6.6, ops: 6, rear: 3 },
  measured: { ceiling: 7.7, rack: 3.2, ops: 11, rear: 2.2 },
} as const;

/** Daylight, as brightness of the view, at which the light picture of the night and that of the day count alone */
const NIGHT_BELOW = 0.02;
const DAY_ABOVE = 0.5;

/** What the film gets of the light in each room: how open the lens is, and white balance against the warm lamps */
const FILM = {
  operations: [1.55, 1.55, 1.6],
  equipment: [1.8, 1.81, 1.88],
} as const;
/** Time that the eye takes to get used to the other room, seconds */
const ADAPTS_S = 0.5;
/** Screens keep their brightness against the film, which holds back white */
const SCREEN_GAIN = 1.9;

const brightness = ([r, g, b]: readonly number[]): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Both rooms of the shelter, from inside. The yard behind the window is drawn by somebody else and handed in. */
/** The soft work light behind each rack in use, meters */
const REAR_PANEL = { width: 0.5, height: 1.8, y: 1.05, z: -1.3 } as const;
/** The ceiling lights hang this far below the ceiling */
const LAMP_DROP = 0.07;

export class IndoorScene {
  readonly walk = new Walk();
  readonly camera = new PerspectiveCamera(54, 1, 0.02, 40);
  readonly pane = new WindowPane();
  private readonly scene_ = new Scene();
  private readonly sun_ = new DirectionalLight('#ffffff', 0);
  private readonly spots_: { light: SpotLight; full: number; isOut?: boolean }[] = [];
  private readonly panels_: RectAreaLight[] = [];
  private readonly sky_ = new HemisphereLight('#f4f3ee', '#a3a5a4', SKY);
  private readonly composer_: EffectComposer;
  private readonly contact_: GTAOPass;
  /** The full look, in rooms whose light is measured */
  private readonly look_: { fine: GTAOPass; screen: ScreenLight; steady: SteadyPass; film: FilmPass; gain: number[]; noise: ((beat: number) => void)[] } | null = null;
  private lookedFrom_ = new Vector3();
  /** Everything but the cables, which the level editor lays anew */
  private readonly shapes_: LightShapes;
  private isPlain_ = false;
  private isClose_ = false;
  private readonly pmrem_: PMREMGenerator;
  private environments_: { equipment: WebGLRenderTarget; operations: WebGLRenderTarget; behind: WebGLRenderTarget | null } | null = null;
  private light_: RoomLight = { daylight: [0, 0, 0], beam: [0, 0, 0], lamps: 1 };
  private capturedAt_ = Number.NaN;
  private sinceCapture_ = REFLECTIONS_EVERY_S;
  private isShadowOld_ = true;
  private lastRedraw_ = 0;
  private lastSecond_ = -1;

  private constructor(
    private readonly renderer_: WebGLRenderer,
    private readonly furnished_: Furnished,
    private readonly uniforms_: BakedUniforms
  ) {
    this.shapes_ = new LightShapes(furnished_.object, undefined, furnished_.cables?.meshes.group);
    this.scene_.background = new Color('#1b1d20');
    this.scene_.environmentIntensity = 1.6;
    this.scene_.add(furnished_.object, this.pane.mesh, this.sky_);
    this.addLamps_();
    this.addWalls_();
    this.pmrem_ = new PMREMGenerator(renderer_);
    this.composer_ = new EffectComposer(renderer_, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }));
    const hasBounce = furnished_.hasBounce === true;
    if (hasBounce) {
      this.sky_.visible = false;
      this.scene_.environmentIntensity = 1;
    }
    const drawRooms = new RenderPass(this.scene_, this.camera);
    if (!hasBounce) this.composer_.addPass(drawRooms);
    this.contact_ = new GTAOPass(this.scene_, this.camera, 1, 1);
    this.contact_.updateGtaoMaterial({ radius: 0.09, distanceExponent: 1.4, thickness: 0.5, scale: 1.1, samples: 16 });
    this.contact_.blendIntensity = 0.9;
    const drawContact = this.contact_.render.bind(this.contact_);
    this.contact_.render = (...args: Parameters<GTAOPass['render']>): void => drawWithout(renderer_, furnished_.overlays, () => drawContact(...args));
    this.composer_.addPass(this.contact_);
    if (hasBounce) {
      // Measured before the picture, whose materials take it from the light of the room only
      this.contact_.output = GTAOPass.OUTPUT.Off;
      this.contact_.updateGtaoMaterial({ radius: 0.28, distanceExponent: 1.6, thickness: 0.6, scale: 1.15, samples: 16 });
      // The same shade again over the width of a finger, from the depth that is there already
      const fine = new GTAOPass(this.scene_, this.camera, 1, 1);
      fine.setGBuffer(this.contact_.depthTexture, this.contact_.normalTexture);
      fine.output = GTAOPass.OUTPUT.Off;
      fine.updateGtaoMaterial({ radius: 0.035, distanceExponent: 1.2, thickness: 0.08, scale: 1.25, samples: 8 });
      const steady = new SteadyPass(this.camera, this.contact_.depthTexture);
      const screen = new ScreenLight(
        this.camera,
        { depth: this.contact_.depthTexture, normal: this.contact_.normalTexture, wide: this.contact_.pdRenderTarget.texture, fine: fine.pdRenderTarget.texture },
        steady
      );
      this.look_ = { fine, screen, steady, film: new FilmPass(), gain: [...FILM.operations], noise: [this.contact_, fine].map(moveNoise) };
      uniforms_.contactMap.value = screen.target.texture;
      for (const pass of [fine, screen, drawRooms, steady]) this.composer_.addPass(pass);
      this.pane.mesh.material.uniforms.isLight.value = 1;
      this.scene_.traverse((o) => {
        const m = (o as Mesh).material;
        if (m instanceof MeshStandardMaterial && m.name === 'Screen') m.emissiveIntensity = SCREEN_GAIN;
      });
    }
    this.composer_.addPass(new UnrealBloomPass(new Vector2(1, 1), 0.05, 0.3, 1.6));
    const output = new OutputPass();
    // The pass finds these out only when it draws, and would build its program then
    output.material.defines = { SRGB_TRANSFER: '', NEUTRAL_TONE_MAPPING: '' };
    this.composer_.addPass(this.look_?.film ?? output);
    this.walk.apply(this.camera);
  }

  static async create(renderer: WebGLRenderer, base: string, pace: Pace, of: string | StationSite = base): Promise<IndoorScene> {
    const uniforms = roomUniforms();
    const rooms = new IndoorScene(renderer, await furnish(renderer, base, uniforms, pace, of), uniforms);
    // Shaders are built for the target and the reflections they will be used with, so something must be there to reflect
    const nothing = rooms.pmrem_.fromScene(new Scene());
    rooms.scene_.environment = nothing.texture;
    for (const u of rooms.furnished_.live) {
      u.tick(0);
      await pace.rest();
    }
    makeAlike(rooms.scene_);
    await prepare(renderer, rooms.furnished_.object, rooms.camera, rooms.scene_, rooms.composer_.readBuffer, pace);
    await prepare(renderer, rooms.scene_, rooms.camera, rooms.scene_, rooms.composer_.readBuffer, pace);
    await rooms.warmUp_(pace);
    nothing.dispose();

    return rooms;
  }

  /** After the first readings: what changed on the screens goes to the device before the first picture asks for it */
  async getReady(pace: Pace): Promise<void> {
    await prepare(this.renderer_, this.scene_, this.camera, this.scene_, this.composer_.readBuffer, pace);
  }

  /**
   * What the first picture would otherwise do in one go: shaders of the last steps, shadows, reflections and the first use
   * of everything on the graphics device. Each step is drawn alone here, very small and not onto the page.
   */
  private async warmUp_(pace: Pace): Promise<void> {
    const { passes, readBuffer } = this.composer_;
    const last = passes[passes.length - 1];
    await preparePasses(this.renderer_, passes.slice(0, -1), this.camera, readBuffer);
    await preparePasses(this.renderer_, [last], this.camera, null);
    const { bounceMap } = this.uniforms_;
    if (bounceMap.value) this.renderer_.initTexture(bounceMap.value);
    await pace.rest();
    await deviceIsFree(this.renderer_);
    await this.takeReflectionsSlowly_(pace);
    const wasEnabled = passes.map((pass) => pass.enabled);
    this.composer_.renderToScreen = false;
    try {
      for (const [i, pass] of passes.entries()) {
        if (pass === last || !wasEnabled[i]) continue;
        for (const other of passes) other.enabled = other === pass;
        this.composer_.render(0);
        await deviceIsFree(this.renderer_);
        await pace.rest();
      }
    } finally {
      for (const [i, pass] of passes.entries()) pass.enabled = wasEnabled[i];
      this.composer_.renderToScreen = true;
      this.look_?.steady.forget();
    }
  }

  /** For the level editor, which furnishes the rooms itself from a layout and moves what is in them */
  static around(renderer: WebGLRenderer, furnished: Furnished, uniforms: RoomUniforms): IndoorScene {
    return new IndoorScene(renderer, furnished, { ...roomUniforms(), ...uniforms });
  }

  private get power_(): Record<keyof typeof LAMPS.filled, number> {
    return this.furnished_.hasBounce ? LAMPS.measured : LAMPS.filled;
  }

  get scene(): Scene {
    return this.scene_;
  }

  /** After something that casts a shadow moved */
  redrawShadows(): void {
    this.isShadowOld_ = true;
  }

  private addLamps_(): void {
    const power = this.power_;
    const lamp = (
      color: string,
      full: number,
      distance: number,
      angle: number,
      from: readonly [number, number, number],
      to: readonly [number, number],
      radius: number,
      intensity: number
    ): void => {
      const light = new SpotLight(color, full, distance, angle, 1, 1.6);
      light.position.set(...from);
      light.target.position.set(from[0], ...to);
      light.castShadow = intensity > 0;
      light.shadow.mapSize.setScalar(2048);
      Object.assign(light.shadow, { radius, bias: -0.0006, normalBias: 0.004, intensity, autoUpdate: false, needsUpdate: true });
      Object.assign(light.shadow.camera, { near: 0.1, far: 6 });
      this.spots_.push({ light, full });
      this.scene_.add(light, light.target);
    };
    const { ceilingX, opsLamps, modeled } = SITE.rooms;
    // A light that was taken out stays dark: the shaders are made for a fixed number
    for (const x of [...ceilingX, ...modeled.ceilingX.slice(ceilingX.length)])
      lamp('#fff4e8', power.ceiling, 7, 1.25, [x, EQUIPMENT_ROOM.height - LAMP_DROP, 0.7], [0, -0.35], 6, 0.75);
    // Work lamps before the two racks in use, set back and low enough to reach between the posts. Without shadows,
    // which would cost more than they show. Their reach ends inside the rack, so that they do not light the units from behind the front panels
    for (const x of SITE.rooms.rackLightX) lamp('#fff4e8', power.rack, 2.2, 0.9, [x, 1.75, 1.64], [0.65, 0.2], 0, 0);
    // Behind them, a tall soft panel each: every rear connector gets the same light, and no unit gets a hot spot
    RectAreaLightUniformsLib.init();
    for (const x of SITE.rooms.rackLightX) {
      const panel = new RectAreaLight('#fff4e8', power.rear, REAR_PANEL.width, REAR_PANEL.height);
      panel.position.set(x, REAR_PANEL.y, REAR_PANEL.z);
      panel.rotation.y = Math.PI; // a rect light shines down its own -z, here toward the backs of the units
      this.panels_.push(panel);
      this.scene_.add(panel);
    }
    for (const [i, [x, z]] of [...opsLamps, ...modeled.opsLamps.slice(opsLamps.length)].entries())
      lamp('#ffe2bd', power.ops, 6, 1.2, [x, OPS_ROOM.height - LAMP_DROP, z], [0, i ? -1 : -1.2], 7, 0.7);

    const { shadow, target } = this.sun_;
    this.sun_.castShadow = true;
    shadow.mapSize.setScalar(2048);
    Object.assign(shadow, { radius: 2, bias: -0.0008, normalBias: 0.006 });
    Object.assign(shadow.camera, { left: -7.6, right: 7.6, top: 7.6, bottom: -7.6, near: 0.5, far: REACH_OF_SUN * 2.2 });
    target.position.set((OPS_ROOM.west + EQUIPMENT_ROOM.east) / 2, 1.2, -0.6);
    this.scene_.add(this.sun_, target);
    this.putOut_(SITE.rooms);
  }

  private putOut_({ ceilingX, rackLightX, opsLamps, modeled }: RoomShape): void {
    const firstOps = modeled.ceilingX.length + rackLightX.length;
    for (const [i, spot] of this.spots_.entries()) {
      spot.isOut = (i >= ceilingX.length && i < modeled.ceilingX.length) || i >= firstOps + opsLamps.length;
      spot.light.intensity = spot.isOut ? 0 : spot.full * this.light_.lamps;
    }
  }

  /** The rooms' walls are open to the lamps, so the sun needs walls of its own: a box with a hole where the window is */
  private addWalls_(): void {
    const material = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const [west, east, north, south, low, high] = [
      OPS_ROOM.west - 0.1,
      EQUIPMENT_ROOM.east + 0.1,
      OPS_ROOM.north - 0.1,
      OPS_ROOM.south + 0.08,
      -0.1,
      Math.max(OPS_ROOM.height, EQUIPMENT_ROOM.height) + 0.2,
    ];
    const wall = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void => {
      const mesh = new Mesh(new BoxGeometry(x1 - x0, y1 - y0, z1 - z0), material);
      mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      mesh.castShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.furnished_.overlays.push(mesh);
      this.scene_.add(mesh);
    };
    const thick = 0.08;
    wall(west, GLASS.left, low, high, south, south + thick);
    wall(GLASS.right, east, low, high, south, south + thick);
    wall(GLASS.left, GLASS.right, low, GLASS.low, south, south + thick);
    wall(GLASS.left, GLASS.right, GLASS.high, high, south, south + thick);
    wall(west, east, low, high, north - thick, north);
    wall(west - thick, west, low, high, north, south);
    wall(east, east + thick, low, high, north, south);
    wall(west, east, high, high + thick, north, south + 0.28); // the roof, with its eave
    this.furnished_.overlays.push(this.pane.mesh);
  }

  /** Puts the ceiling lights where a changed layout has them */
  hangLamps(shape: RoomShape): void {
    const { ceilingX, rackLightX, opsLamps, equipment, ops, modeled } = shape;
    const place = (i: number, x: number, y: number, z?: number): void => {
      const { light } = this.spots_[i];
      const at = [x, y, z ?? light.position.z] as const;
      if (light.position.equals(new Vector3(...at))) return;
      light.target.position.x = x;
      light.position.set(...at);
      light.target.updateMatrixWorld();
      light.shadow.needsUpdate = true;
    };
    for (const [i, x] of ceilingX.entries()) place(i, x, equipment.height - LAMP_DROP);
    for (const [i, [x, z]] of opsLamps.entries()) place(modeled.ceilingX.length + rackLightX.length + i, x, ops.height - LAMP_DROP, z);
    this.putOut_(shape);
  }

  /** `toSun` points to the sun or moon, in the coordinates of the rooms */
  setLight(light: RoomLight, toSun: Vector3, rain: number): void {
    this.light_ = light;
    this.uniforms_.daylight.value.set(...light.daylight);
    this.uniforms_.lamps.value = light.lamps;
    this.uniforms_.night.value = 1 - MathUtils.smoothstep(brightness(light.daylight), NIGHT_BELOW, DAY_ABOVE);
    for (const { light: spot, full, isOut } of this.spots_) spot.intensity = isOut ? 0 : full * light.lamps;
    for (const panel of this.panels_) panel.intensity = this.power_.rear * light.lamps;
    this.sky_.intensity = SKY * light.lamps;
    this.furnished_.materials.Daylight.emissive.setRGB(...light.daylight);
    this.pane.mesh.material.uniforms.rain.value = rain;
    this.pane.mesh.material.uniforms.flat_.value.set(...light.daylight);
    const isIn = toSun.z > 0.02 && toSun.y > 0;
    const peak = Math.max(...light.beam, 1e-6);
    this.sun_.color.setRGB(light.beam[0] / peak, light.beam[1] / peak, light.beam[2] / peak);
    this.sun_.intensity = isIn ? peak : 0;
    const at = toSun.clone().multiplyScalar(REACH_OF_SUN).add(this.sun_.target.position);
    if (this.sun_.position.distanceToSquared(at) < 1e-4) return;
    this.sun_.position.copy(at);
    this.isShadowOld_ = true;
  }

  /** What the equipment shows, by unit: `hpa.A` */
  setStates(states: Readonly<Record<string, UnitState>>, clockMs: number): void {
    stationClock.ms = clockMs;
    this.furnished_.clock.set(clockMs);
    for (const u of this.furnished_.live) if (states[u.key]) u.setState(states[u.key]);
    // It shows seconds, and is drawn only while the player is in its room
    if (Math.floor(clockMs / 1000) !== this.lastSecond_) {
      this.lastSecond_ = Math.floor(clockMs / 1000);
      this.furnished_.utcClock?.redraw();
    }
    if (Math.floor(clockMs / 60_000) === this.lastRedraw_) return;
    this.lastRedraw_ = Math.floor(clockMs / 60_000);
    for (const u of this.furnished_.live) u.redraw();
  }

  /** Lights up the cable at a place in the picture, -1 to 1 from left to right and from bottom to top, and tells its name */
  chooseCable(x: number, y: number): CableName | undefined {
    const { cables, object } = this.furnished_;
    if (!cables) return undefined;
    this.camera.updateMatrixWorld();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(x, y), this.camera);

    return cables.choose(ray, object);
  }

  /** The unit with lamps at this point of the picture, by its key */
  unitAt(x: number, y: number): string | undefined {
    this.camera.updateMatrixWorld();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(x, y), this.camera);
    // Only what is seen there: nothing through a wall or another unit
    const seen = this.furnished_.live.some((u) => u.key !== 'room' && u.isLampsUnder(ray.ray)) ? firstMet(ray, this.furnished_.object) : undefined;
    if (seen === undefined) return undefined;
    const point = ray.ray.at(seen, new Vector3());
    let best: { key: string; size: number } | undefined;
    for (const u of this.furnished_.live) {
      // The room's own lamps are those of the neighbors' cabinets, spread all over it
      const size = u.key === 'room' ? undefined : u.lampSizeAt(point);
      if (size !== undefined && (!best || size < best.size)) best = { key: u.key, size };
    }

    return best?.key;
  }

  /** The status lamps of a unit in words, after its name */
  lampsOf(key: string): string {
    const words = this.furnished_.live.find((u) => u.key === key)?.lampWords;

    return words ? `${unitName(key)}. ${words}` : '';
  }

  /** The cable at this point of the picture, by its id. Lights nothing. */
  cableAt(x: number, y: number): string | undefined {
    const { cables, object } = this.furnished_;
    if (!cables) return undefined;
    this.camera.updateMatrixWorld();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(x, y), this.camera);

    return cables.at(ray, object);
  }

  /** Every cable there is to read, for those who cannot point at one */
  cableList(): (CableName & { id: string })[] {
    return (this.furnished_.cables?.plan.cables ?? []).flatMap(({ id }) => {
      const name = cableName(this.furnished_.cables!.layout, catalogFile as unknown as PartsCatalog, id);

      return name ? [{ id, ...name }] : [];
    });
  }

  showCable(...ids: string[]): void {
    this.furnished_.cables?.meshes.highlight(...ids);
  }

  /** Lights no cable */
  leaveCable(): void {
    this.furnished_.cables?.meshes.highlight(undefined);
  }

  /** Close to a unit, fewer triangles would show as corners on its keys and handles */
  lookClose(isClose: boolean): void {
    this.isClose_ = isClose;
    this.shapes_.use(this.isPlain_ && !isClose);
  }

  setEffects(settings: GraphicsSettings): void {
    const { contactShading: isOn, fullLight, detail, shadows } = settings;
    this.uniforms_.simple.value = Number(!fullLight);
    drawWith(this.composer_, settings);
    if (sizeShadows(this.renderer_, this.scene_, shadows)) this.isShadowOld_ = true;
    this.isPlain_ = detail < 1;
    this.shapes_.use(this.isPlain_ && !this.isClose_);
    this.contact_.enabled = isOn;
    if (!this.look_) return;
    for (const pass of [this.look_.fine, this.look_.screen, this.look_.steady]) pass.enabled = isOn;
    this.look_.steady.forget();
  }

  resize(width: number, height: number): void {
    this.composer_.setSize(width, height);
    this.camera.aspect = width / height;
    this.walk.apply(this.camera);
  }

  /** Before the yard is drawn, so both are seen by the same eye */
  tick(dt: number): void {
    this.walk.tick(dt);
    this.walk.apply(this.camera);
    this.sinceCapture_ += dt;
    const { uniforms } = this.pane.mesh.material;
    uniforms.time.value = (uniforms.time.value + dt) % 1000;
    const isInOps = this.camera.position.x < ROOM_DOOR.x;
    for (const u of this.furnished_.live) if (u.position.x < ROOM_DOOR.x === isInOps) u.tick(dt);
  }

  draw(dt: number): void {
    const { toneMapping, toneMappingExposure } = this.renderer_;
    this.renderer_.toneMapping = NeutralToneMapping;
    this.renderer_.toneMappingExposure = 1;
    const now = brightness(this.light_.daylight) + 0.1;
    if (this.sinceCapture_ >= REFLECTIONS_EVERY_S && !(Math.abs(now / this.capturedAt_ - 1) < NEW_LIGHT)) this.takeReflections_();
    const place = this.place_;
    this.scene_.environment = (this.environments_?.[place] ?? this.environments_?.equipment)?.texture ?? null;
    this.aimLook_(place, dt);
    this.renderer_.shadowMap.needsUpdate = this.isShadowOld_;
    this.isShadowOld_ = false;
    const steady = this.look_?.steady.enabled ? this.look_.steady : null;
    steady?.shift();
    // The passes draw the same rooms several times, and nothing moves between them
    this.scene_.updateMatrixWorld();
    this.furnished_.parts?.follow();
    this.scene_.matrixWorldAutoUpdate = false;
    this.composer_.render(dt);
    this.scene_.matrixWorldAutoUpdate = true;
    steady?.straighten();
    this.renderer_.shadowMap.needsUpdate = false;
    Object.assign(this.renderer_, { toneMapping, toneMappingExposure });
  }

  /** Which of the reflections fits where the camera stands */
  private get place_(): 'operations' | 'equipment' | 'behind' {
    const { x, z } = this.camera.position;
    if (x < ROOM_DOOR.x) return 'operations';

    return this.environments_?.behind && z < BEHIND_RACKS ? 'behind' : 'equipment';
  }

  private aimLook_(place: 'operations' | 'equipment' | 'behind', dt: number): void {
    if (!this.look_) return;
    const isInOps = place === 'operations';
    const room = isInOps ? OPS_ROOM : EQUIPMENT_ROOM;
    const { film, gain, steady } = this.look_;
    const part = 1 - Math.exp(-dt / ADAPTS_S);
    for (const [i, v] of FILM[isInOps ? 'operations' : 'equipment'].entries()) gain[i] += (v - gain[i]) * part;
    film.setGain(gain);
    // Whoever is put down somewhere else has no last picture of that place
    if (this.lookedFrom_.distanceToSquared(this.camera.position) > 0.5) steady.forget();
    this.lookedFrom_.copy(this.camera.position);
    this.uniforms_.beat.value = steady.beat;
    for (const move of this.look_.noise) move(steady.beat);
    const u = this.uniforms_;
    u.contact.value = Number(this.contact_.enabled);
    u.contactSize.value.set(this.composer_.readBuffer.width, this.composer_.readBuffer.height);
    u.mirror.value = 1;
    u.mirrorAt.value.set(...(SITE.rooms.reflections[place] ?? SITE.rooms.reflections.equipment));
    u.mirrorMin.value.set(room.west, 0, room.north);
    u.mirrorMax.value.set(room.east, room.height, room.south);
  }

  /**
   * Measures the light that the rooms throw back, for the file that the game reads (`bounce.bin`). One kind of light at a
   * time, so that no cloud asks for another file. Only for making the file: the rooms are not fit to show afterwards.
   */
  async measureLight(pace: Pace): Promise<Uint16Array> {
    const { bakeBounce } = await import('./bounce-bake');
    const glowing = new Set<MeshStandardMaterial>();
    this.scene_.traverse((o) => {
      const m = (o as Mesh).material;
      if (m instanceof MeshStandardMaterial && m.name !== 'Daylight') glowing.add(m);
    });
    this.scene_.background = null;
    this.scene_.environmentIntensity = 0;
    this.pane.mesh.visible = this.sky_.visible = false;
    this.uniforms_.contact.value = this.uniforms_.mirror.value = 0;

    return bakeBounce(this.renderer_, this.scene_, this.uniforms_, pace, (part) => {
      const isLamps = part === 'lamps';
      // The lamps in the ceiling light the things themselves, so only what they throw back counts
      for (const m of glowing) if (!isLamps || m.name === 'Lamp') m.emissiveIntensity = 0;
      this.setLight({ daylight: isLamps ? [0, 0, 0] : [1, 1, 1], beam: [0, 0, 0], lamps: Number(isLamps) }, this.sun_.position, 0);
    });
  }

  private takeReflections_(): void {
    const steps = this.reflectionSteps_();
    while (!steps.next().done);
  }

  private async takeReflectionsSlowly_(pace: Pace): Promise<void> {
    for (const _ of this.reflectionSteps_()) {
      await deviceIsFree(this.renderer_);
      await pace.rest();
    }
  }

  /** One room at a time, so that the first time can give the browser a break between them */
  private *reflectionSteps_(): Generator<void, void> {
    const { contact, mirror } = this.uniforms_;
    const { isFlat } = this.pane.mesh.material.uniforms;
    const take = (at: readonly [number, number, number]): WebGLRenderTarget => {
      contact.value = mirror.value = 0;
      isFlat.value = 1;
      const taken = this.pmrem_.fromScene(this.scene_, 0.01, 0.05, 20, { position: new Vector3(...at) });
      isFlat.value = 0;

      return taken;
    };
    const old = this.environments_;
    this.furnished_.parts?.follow();
    const { equipment: equipmentAt, operations: operationsAt, behind: behindAt } = SITE.rooms.reflections;
    this.renderer_.shadowMap.needsUpdate = true;
    const equipment = take(equipmentAt);
    yield;
    const operations = take(operationsAt);
    yield;
    const behind = behindAt && this.look_ ? take(behindAt) : null;
    this.environments_ = { equipment, operations, behind };
    old?.equipment.dispose();
    old?.operations.dispose();
    old?.behind?.dispose();
    this.scene_.environment = operations.texture;
    this.capturedAt_ = brightness(this.light_.daylight) + 0.1;
    this.sinceCapture_ = 0;
  }

  dispose(): void {
    this.shapes_.dispose();
    this.scene_.traverse((o) => {
      const { geometry, material } = o as Partial<{ geometry: { dispose(): void }; material: Material | Material[] }>;
      geometry?.dispose();
      for (const m of [material ?? []].flat()) {
        for (const value of Object.values(m)) if (value instanceof Texture) value.dispose();
        m.dispose();
      }
    });
    this.furnished_.parts?.dispose();
    this.furnished_.cables?.meshes.dispose();
    for (const { light } of this.spots_) light.dispose();
    this.sun_.dispose();
    this.environments_?.equipment.dispose();
    this.environments_?.operations.dispose();
    this.environments_?.behind?.dispose();
    this.pmrem_.dispose();
    this.uniforms_.bounceMap.value?.dispose();
    for (const pass of this.composer_.passes) pass.dispose();
    this.composer_.dispose();
  }
}
