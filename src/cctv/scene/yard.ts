import { indexEach } from '@app/graphics/index-each';
import {
  BoxGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  DodecahedronGeometry,
  DoubleSide,
  Euler,
  InstancedMesh,
  LinearFilter,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  NoColorSpace,
  type Object3D,
  PlaneGeometry,
  QuadraticBezierCurve3,
  Quaternion,
  RepeatWrapping,
  type Scene,
  SpotLight,
  SRGBColorSpace,
  MeshStandardMaterial as Standard,
  type Texture,
  TextureLoader,
  TubeGeometry,
  Vector3,
  type WebGLRenderer,
} from 'three';
import type { CctvDish, CctvDishUnit, CctvSite, CctvVehicle } from '../cctv-sites';
import { isMesh, loadModel } from './load-model';
import { buildOpsAnnex, type OpsAnnex } from './ops-annex';
import type { PassingClouds } from './passing-clouds';
import { Sky } from './sky';
import { addCloudShade, addWeathering, addWind, groundMaterial, type SharedUniforms } from './surface-shaders';

export const ASSETS = '/cctv/';
const GROUND = -0.12;
const UP = new Vector3(0, 1, 0);
/** Materials that show rain, ice and snow, and how rain has streaked them */
const WEATHERED = /Paint|Galvanized|Concrete|Stone|Slate|Harling|GlassFiber|Timber|rock/u;
type Wear = NonNullable<Parameters<typeof addWeathering>[2]>;
/** How road dirt and weather sit on cars and on what people leave in the yard; anything else from that kit gets LEFT_OUT */
const ROAD_WEAR: Readonly<Record<string, Wear | null>> = {
  CarPaint: { runs: 0.14, tone: 0.16, holdsSnow: true, splash: 1 },
  CarGlass: { runs: 0.05, tone: 0.1, holdsSnow: true, splash: 0.25 },
  CarTrim: { runs: 0.05, tone: 0.2, holdsSnow: true, splash: 0.7 },
  Tire: { runs: 0, tone: 0.25, splash: 0.75 },
  WheelSteel: { runs: 0.1, tone: 0.2, splash: 0.6 },
  HeadLamp: null,
  TailLamp: null,
  AmberLens: null,
};
const LEFT_OUT: Wear = { runs: 0.2, tone: 0.18, holdsSnow: true, splash: 0.35 };
/** Yard lamps are never two alike: color, share of full brightness, and whether the lamp is about to fail */
const LAMPS = [
  { color: 0xfff0da, power: 1, isFailing: false },
  { color: 0xffd9a8, power: 0.72, isFailing: true },
  { color: 0xeef3ff, power: 1.1, isFailing: false },
  { color: 0xffe6c4, power: 0.85, isFailing: false },
  { color: 0xfff4e6, power: 0.6, isFailing: false },
] as const;
const LAMP_CANDELA = 420;
/** Lit parts by material name, with their color and brightness after dark */
const GLOW: Readonly<Record<string, readonly [number, number]>> = {
  Lamp: [0xfff0da, 9],
  LampGlow: [0xfff0da, 9],
  WindowGlow: [0xffc98a, 1.1],
  Obstruction: [0xff1a08, 9],
};

export interface Yard {
  /** The sun by day, the moon by night */
  sun: DirectionalLight;
  sky: Sky;
  /** Cutouts the contact-shading pass would draw as solid cards */
  skipOcclusion: Object3D[];
  /** Low plants that disappear under snow */
  buriedBySnow: Object3D[];
  /** The operations room as it looks from the yard; null where the shelter has none */
  annex: OpsAnnex | null;
  setLamps(areOn: boolean): void;
  /** Seen from the rooms: cars that would fill the window are left out. Returns true when one was, so shadows are new. */
  setWindowView(isOn: boolean): boolean;
  /** Cars come and go with the shifts. Returns true when one did, so shadows are new. */
  setHour(hour: number): boolean;
  tick(dt: number): void;
}

type Place = (name: string, spots: Matrix4[], options?: { isPlant?: boolean; isBuried?: boolean; paint?: readonly [number, number, number] }) => InstancedMesh[];
interface Plot {
  mid: { x: number; z: number };
  half: { x: number; z: number };
}

/** Same sequence on every visit, so the plants do not move between shifts */
function random(seed: number): () => number {
  let s = seed;

  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const spot = (x: number, y: number, z: number, turn = 0, size = 1): Matrix4 =>
  new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, turn), new Vector3(size, size, size));

/** The same, a little crooked: nothing stands plumb for long */
const leaning = (x: number, y: number, z: number, turn: number, lean: readonly [number, number], size = 1): Matrix4 =>
  new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(lean[0], turn, lean[1], 'YXZ')), new Vector3(size, size, size));

async function picture(path: string, isColor: boolean, repeat = true): Promise<Texture> {
  const t = await new TextureLoader().loadAsync(`${ASSETS}${path}.webp`);
  t.colorSpace = isColor ? SRGBColorSpace : NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 12;

  return t;
}

const loadUnit = (name: string): Promise<Object3D> => loadModel(`${ASSETS}shared/units/${name}.glb`);

export interface Dish {
  model: Object3D;
  /** Units in place for the antenna at azimuth 0, elevation 0, and the joint each is bolted to */
  units: { object: Object3D; on: CctvDishUnit['on'] }[];
}

export async function loadDish({ model, units = [] }: CctvDish): Promise<Dish> {
  const [dish, ...objects] = await Promise.all([loadModel(`${ASSETS}${model}`), ...units.map(({ name }) => loadUnit(name))]);
  objects.forEach((object, i) => {
    const { at, turn = 0 } = units[i];
    object.position.set(...at);
    object.rotation.y = turn;
  });
  return { model: dish, units: objects.map((object, i) => ({ object, on: units[i].on })) };
}

export async function buildYard(scene: Scene, renderer: WebGLRenderer, site: CctvSite, shared: SharedUniforms, passing: PassingClouds): Promise<Yard> {
  const { yard, assets } = site;
  const { field } = site.ground;
  const plot: Plot = {
    mid: { x: (yard.west + yard.east) / 2, z: -(yard.south + yard.north) / 2 }, // three.js z is south
    half: { x: (yard.east - yard.west) / 2, z: (yard.north - yard.south) / 2 },
  };
  const { mid, half } = plot;
  const [clouds, landColor, landShape, shade, gravel, gravelNormal, dirt, dirtNormal, grass, grassNormal, kit, own, life, ...units] = await Promise.all([
    picture('shared/clouds', false),
    picture(`${assets}horizon_color`, true),
    picture(`${assets}horizon_shape`, false),
    picture(`${assets}yard_ao`, false, false),
    picture('shared/gravel_color', true),
    picture('shared/gravel_normal', false),
    picture('shared/dirt_color', true),
    picture('shared/dirt_normal', false),
    picture(`shared/${field}_color`, true),
    picture(`shared/${field}_normal`, false),
    loadModel(`${ASSETS}shared/kit.glb`),
    loadModel(`${ASSETS}${assets}yard.glb`),
    loadModel(`${ASSETS}shared/yard_life.glb`),
    ...[...new Set(site.units.map(({ name }) => name))].map(loadUnit),
  ]);

  const sky = new Sky(renderer, site, { clouds, landColor, landShape });
  scene.add(sky.mesh);

  const reach = Math.hypot(half.x, half.z) + 4;
  const sun = new DirectionalLight(0xffffff, 1);
  sun.target.position.set(mid.x, 0, mid.z);
  sun.castShadow = true;
  const size = Math.min(renderer.capabilities.maxTextureSize, 6144);
  sun.shadow.mapSize.set(size, size);
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 10, far: 220 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 3.5;
  scene.add(sun, sun.target);

  const ground = new Mesh(new PlaneGeometry(240, 220), groundMaterial({ gravel, gravelNormal, dirt, dirtNormal, grass, grassNormal, shade }, site, shared));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(mid.x, GROUND, mid.z);
  ground.receiveShadow = true;
  ground.renderOrder = -5;
  scene.add(ground);

  const skipOcclusion: Object3D[] = [sky.mesh];
  const buriedBySnow: Object3D[] = [];
  const glowing: { material: MeshStandardMaterial; brightness: number }[] = [];
  const done = new Set<Material>();
  const used = new Set<Material>();
  life.traverse((o) => {
    if (isMesh(o)) used.add(o.material as Material);
  });
  const dress = (material: MeshStandardMaterial): void => {
    if (done.has(material)) return;
    done.add(material);
    if (used.has(material)) {
      const wear = ROAD_WEAR[material.name];
      if (wear !== null) addWeathering(material, shared, wear ?? LEFT_OUT);
    } else if (WEATHERED.test(material.name)) addWeathering(material, shared, { runs: 0.3, tone: 0.12, holdsSnow: true });
    const glow = GLOW[material.name];
    if (!glow) return;
    material.emissive.set(glow[0]);
    material.emissiveMap = null;
    glowing.push({ material, brightness: glow[1] });
  };

  // Fixed pieces stay where the model puts them. KIT_ pieces are copied around.
  const parts = new Map<string, Object3D>();
  for (const model of [kit, own, life, ...units]) {
    model.updateMatrixWorld(true);
    for (const o of [...model.children]) {
      if (o.name.startsWith('KIT_')) {
        parts.set(o.name.slice(4), o);
        continue;
      }
      o.traverse((c) => {
        if (!isMesh(c)) return;
        c.castShadow = c.receiveShadow = true;
        const material = c.material as MeshStandardMaterial;
        if (material.transparent || material.alphaTest > 0) {
          c.castShadow = false;
          skipOcclusion.push(c);
        }
        dress(material);
      });
      scene.add(o);
    }
  }

  const windy = new Set<Material>();
  const place: Place = (name, spots, { isPlant = false, isBuried = false, paint } = {}) => {
    const part = parts.get(name);
    if (!part) throw new Error(`Yard model has no piece named KIT_${name}`);
    const placed: InstancedMesh[] = [];
    if (spots.length === 0) return placed;
    part.traverse((c) => {
      if (!isMesh(c)) return;
      const material = c.material as MeshStandardMaterial;
      const isCutout = isPlant || material.transparent || material.alphaTest > 0;
      // Leaves are cut out hard. Chain-link is blended, or the wire would vanish a few meters away.
      if (isPlant) Object.assign(material, { transparent: false, depthWrite: true, alphaTest: 0.33, alphaToCoverage: true, side: DoubleSide });
      else if (isCutout) Object.assign(material, { transparent: true, depthWrite: false, side: DoubleSide });
      else dress(material);
      for (const map of [material.map, material.normalMap]) if (map) map.anisotropy = 8;
      if (isPlant && !windy.has(material)) {
        windy.add(material);
        addWind(material, shared);
      }
      const mesh = new InstancedMesh(c.geometry, material, spots.length);
      spots.forEach((m, i) => mesh.setMatrixAt(i, m.clone().multiply(c.matrixWorld)));
      if (isPlant) {
        // Some green, some gone to straw
        const straw = random(spots.length + 5);
        const tint = new Color();
        const dry = new Color(...site.plants.dry);
        spots.forEach((_, i) => mesh.setColorAt(i, tint.setRGB(...site.plants.fresh).lerp(dry, straw() ** 1.5)));
      }
      if (paint && material.name === 'CarPaint') spots.forEach((_, i) => mesh.setColorAt(i, new Color(...paint)));
      mesh.castShadow = !isCutout;
      mesh.receiveShadow = true;
      if (isCutout) skipOcclusion.push(mesh);
      if (isBuried) buriedBySnow.push(mesh);
      scene.add(mesh);
      placed.push(mesh);
    });

    return placed;
  };

  const annex = addShelterRooms(scene, site, dress);
  if (site.fence !== 'own') addFence(site, plot, place);
  for (const { name, east, north, up = 0.02, turn = 0 } of [...site.pieces, ...site.units]) place(name, [spot(east, up, -north, turn)]);
  addPowerLine(scene, site.powerLine, (spots) => place('pole', spots));
  sowPlants(site, plot, place);
  const cars = parkCars(scene, site, place, skipOcclusion);
  for (const kind of new Set(site.clutter.map(({ name }) => name))) {
    const all = site.clutter.filter(({ name }) => name === kind);
    place(
      kind,
      all.map(({ east, north, up = GROUND, turn = 0 }) => spot(east, up, -north, turn))
    );
  }
  buriedBySnow.push(...addLitter(scene, site, plot, place, shared));
  shadeAll(scene, passing, shared);
  const lamps = addLamps(scene, site);

  let areLampsOn = false;
  let time = 0;
  let hour = 0;
  let isWindowView = false;
  const showCars = (): boolean => {
    let isChanged = false;
    for (const { shift, isBeforeWindow, objects } of cars) {
      const isOnShift = !shift || (shift[0] < shift[1] ? hour >= shift[0] && hour < shift[1] : hour >= shift[0] || hour < shift[1]);
      const isHere = isOnShift && !(isWindowView && isBeforeWindow);
      for (const o of objects) {
        isChanged ||= o.visible !== isHere;
        o.visible = isHere;
      }
    }

    return isChanged;
  };

  return {
    sun,
    sky,
    skipOcclusion,
    buriedBySnow,
    annex,
    setHour: (now) => {
      hour = now;

      return showCars();
    },
    setWindowView: (isOn) => {
      isWindowView = isOn;

      return showCars();
    },
    tick: (dt) => {
      time = (time + dt) % 3600;
      // Never remove a light: the number of lights is compiled into every material
      lamps.forEach((lamp, i) => {
        const { power, isFailing } = LAMPS[i % LAMPS.length];
        // An old lamp drops out for an instant every so often
        const isOut = isFailing && Math.sin(time * 0.61) > 0.93 && Math.sin(time * 47) * Math.sin(time * 31) > 0.1;
        lamp.intensity = areLampsOn ? LAMP_CANDELA * power * (isOut ? 0.25 : 1 + 0.02 * Math.sin(time * 9 + i)) : 0;
      });
    },
    setLamps: (areOn) => {
      areLampsOn = areOn;
      annex?.setLit(areOn);
      for (const { material, brightness } of glowing) material.emissiveIntensity = areOn ? brightness : 0;
    },
  };
}

/** Puts the shelter where the site wants it, and builds on the operations room its rooms need */
function addShelterRooms(scene: Scene, { shelter, rooms }: CctvSite, dress: (material: MeshStandardMaterial) => void): OpsAnnex | null {
  if (!shelter) return null;
  const hut = scene.children.find(({ name }) => name.startsWith('YardShelter'));
  if (!hut) throw new Error('Yard model has no shelter to move');
  hut.position.set(shelter.east, GROUND, -shelter.north);
  hut.rotation.set(0, shelter.turn, 0);
  if (!rooms) return null;
  const annex = buildOpsAnnex(hut);
  for (const material of annex.materials) dress(material);
  hut.add(annex.object);

  return annex;
}

/** Lets passing clouds dim every lit material below `root`. Call it once per object, after all other shader changes. */
export function shadeAll(root: Object3D, passing: PassingClouds, shared: SharedUniforms): void {
  const lit = new Set<MeshStandardMaterial>();
  root.traverse((o) => {
    if (!isMesh(o)) return;
    for (const m of [o.material].flat() as MeshStandardMaterial[]) if (m.isMeshStandardMaterial) lit.add(m);
  });
  for (const m of lit) {
    // Those without weather go through the same program, which then leaves them alone
    if (!m.transparent && !(m.alphaTest > 0) && !Object.hasOwn(m, 'customProgramCacheKey')) addWeathering(m, shared, { isClean: true });
    addCloudShade(m, passing);
  }
}

/** Soft dark patch that sits under a car, where neither sun nor sky gets in */
function underCar(): MeshBasicMaterial {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const [u, v] = [Math.abs(((i % n) + 0.5) / n - 0.5) * 2, Math.abs((Math.floor(i / n) + 0.5) / n - 0.5) * 2];
    const [a, b] = [Math.min(1, (1 - u) / 0.38), Math.min(1, (1 - v) / 0.2)];
    data[i * 4 + 3] = 215 * a * a * (3 - 2 * a) * b * b * (3 - 2 * b);
  }
  const map = new DataTexture(data, n, n);
  map.magFilter = LinearFilter;
  map.needsUpdate = true;

  return new MeshBasicMaterial({ map, color: 0x000000, transparent: true, depthWrite: false });
}

function parkCars(
  scene: Scene,
  { vehicles }: CctvSite,
  place: Place,
  skipOcclusion: Object3D[]
): { shift: CctvVehicle['shift']; isBeforeWindow: CctvVehicle['isBeforeWindow']; objects: Object3D[] }[] {
  const dark = underCar();

  return vehicles.map(({ name, east, north, turn = 0, paint, shift, isBeforeWindow }) => {
    const objects: Object3D[] = place(name, [spot(east, GROUND, -north, turn)], { paint });
    const patch = new Mesh(new PlaneGeometry(2.3, 5.2).rotateX(-Math.PI / 2), dark);
    patch.position.set(east, GROUND + 0.015, -north);
    patch.rotation.y = turn;
    patch.renderOrder = -4;
    scene.add(patch);
    skipOcclusion.push(patch);

    return { shift, isBeforeWindow, objects: [...objects, patch] };
  });
}

/** Loose stones, dead leaves and a few fallen branches. Returns what snow hides. */
function addLitter(scene: Scene, { leaves, dishes, parking }: CctvSite, { mid, half }: Plot, place: Place, shared: SharedUniforms): Object3D[] {
  const rand = random(411);
  const somewhere = (edge: number): [number, number] => {
    for (;;) {
      // Wind and wheels sweep things toward the fence
      const [u, v] = [rand() * 2 - 1, rand() * 2 - 1].map((t) => Math.sign(t) * Math.abs(t) ** edge);
      const [x, z] = [mid.x + u * (half.x - 0.4), mid.z + v * (half.z - 0.4)];
      if (!dishes.some((d) => Math.max(Math.abs(x - d.east), Math.abs(z + d.north)) < d.pad / 2 + 0.05)) return [x, z];
    }
  };
  const strew = (geometry: BoxGeometry | DodecahedronGeometry, material: Standard, count: number, make: () => { at: Matrix4; color: Color }): InstancedMesh => {
    const mesh = new InstancedMesh(indexEach(geometry), material, count);
    for (let i = 0; i < count; i++) {
      const { at, color } = make();
      mesh.setMatrixAt(i, at);
      mesh.setColorAt(i, color);
    }
    mesh.receiveShadow = true;
    scene.add(mesh);

    return mesh;
  };
  const shape = (x: number, y: number, z: number, size: Vector3, tilt: number): Matrix4 =>
    new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler((rand() - 0.5) * tilt, rand() * 6.3, (rand() - 0.5) * tilt)), size);

  const stone = new Standard({ roughness: 0.95 });
  addWeathering(stone, shared, { runs: 0, tone: 0.3, holdsSnow: true });
  const stones = strew(new DodecahedronGeometry(1, 0), stone, 1500, () => {
    const [x, z] = somewhere(0.9);
    const r = 0.012 + 0.05 * rand() ** 4;
    const gray = 0.14 + rand() * 0.24;
    return { at: shape(x, GROUND + r * 0.25, z, new Vector3(r * (0.8 + rand() * 0.6), r * 0.65, r), 0.8), color: new Color(gray * 1.04, gray, gray * 0.93) };
  });
  stones.castShadow = true;
  const hidden: Object3D[] = [stones];
  if (leaves > 0) {
    const leaf = new Standard({ roughness: 0.85 });
    hidden.push(
      strew(new BoxGeometry(1, 0.04, 0.7), leaf, leaves, () => {
        const [x, z] = somewhere(0.35);
        const size = 0.035 + rand() * 0.035;
        const color = new Color(0.2, 0.09, 0.03).lerp(new Color(0.3, 0.2, 0.09), rand());
        return { at: shape(x, GROUND + 0.012, z, new Vector3(size, size, size), 0.7), color };
      })
    );
    for (const name of ['branch0', 'branch1', 'branch2']) {
      const spots = Array.from({ length: 4 }, () => somewhere(0.4)).filter(
        ([x, z]) => Math.abs(x - parking.east) > parking.width / 2 || Math.abs(z + parking.north) > parking.depth / 2
      );
      hidden.push(
        ...place(
          name,
          spots.map(([x, z]) => spot(x, GROUND, z, rand() * 6.3, 0.8 + rand() * 0.7))
        )
      );
    }
  }

  return hidden;
}

function addLamps(scene: Scene, { lamps }: CctvSite): SpotLight[] {
  return lamps.map(({ from, to }, i) => {
    const lamp = new SpotLight(LAMPS[i % LAMPS.length].color, 0, 0, 1.2, 0.8, 2);
    lamp.position.set(...from);
    lamp.target.position.set(...to);
    // One set of shadows is enough to read as lamplight, and each costs a texture in every material
    if (i === 0) {
      lamp.castShadow = true;
      lamp.shadow.mapSize.set(2048, 2048);
      Object.assign(lamp.shadow.camera, { near: 0.6, far: 60 });
      lamp.shadow.bias = -0.0006;
      lamp.shadow.normalBias = 0.03;
      lamp.shadow.radius = 3;
    }
    scene.add(lamp, lamp.target);

    return lamp;
  });
}

function addFence({ yard, fence }: CctvSite, { mid, half }: Plot, place: Place): void {
  const rand = random(31);
  const panels: Matrix4[] = [];
  const gate: Matrix4[] = [];
  const walls: Matrix4[][] = [[], [], [], []];
  for (let side = 0; side < 4; side++) {
    const turn = (side * Math.PI) / 2;
    const [along, away] = side % 2 ? [half.z, half.x] : [half.x, half.z];
    for (let i = 0; i < along; i++) {
      const p = new Vector3(-along + 1 + i * 2, 0, -away).applyAxisAngle(UP, turn);
      const [x, z] = [p.x + mid.x, p.z + mid.z];
      const isGate = x > yard.east - 1 && Math.abs(z + yard.gateNorth) < 1.5;
      if (fence === 'stone') {
        // Four built lengths, turned end for end at random, make a wall that does not repeat
        if (!isGate) walls[Math.floor(rand() * 4)].push(spot(x, GROUND, z, turn + (rand() < 0.5 ? Math.PI : 0)));
      } else (isGate ? gate : panels).push(leaning(x, GROUND, z, turn, [(rand() - 0.5) * 0.035, (rand() - 0.5) * 0.012]));
    }
  }
  if (fence === 'stone') walls.forEach((spots, i) => place(`wall${i}`, spots));
  else {
    place('fence', panels);
    place('panel', gate);
  }
}

function addPowerLine(scene: Scene, line: CctvSite['powerLine'], placePoles: (spots: Matrix4[]) => void): void {
  const poles = line.map(([x, north], i) => {
    const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(line.length - 1, i + 1)]];
    const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);

    return { x, z: -north, heading };
  });
  placePoles(poles.map(({ x, z, heading }) => leaning(x, GROUND - 0.2, z, Math.PI / 2 + heading, [Math.sin(x * 7) * 0.012, Math.sin(x * 3) * 0.02], 1.25)));
  const wire = new Standard({ color: 0x1a1a1a, roughness: 0.7 });
  for (const offset of [-0.55, 0.05, 0.55]) {
    for (let i = 0; i + 1 < poles.length; i++) {
      const [a, b] = [poles[i], poles[i + 1]].map(({ x, z, heading }) => new Vector3(x + offset * Math.sin(heading), 8.55, z + offset * Math.cos(heading)));
      const drop = 1.35 * Math.min(1.6, (a.distanceTo(b) / 38) ** 1.5);
      const sag = a
        .clone()
        .lerp(b, 0.5)
        .setY(8.55 - drop);
      scene.add(new Mesh(new TubeGeometry(new QuadraticBezierCurve3(a, sag, b), 24, 0.012, 5), wire));
    }
  }
}

/** Dense outside the fence, a ragged strip along it, a few weeds in the gravel */
function sowPlants({ yard, dishes, plants, parking }: CctvSite, { mid, half }: Plot, place: Place): void {
  const rand = random(77);
  const spots = new Map<string, Matrix4[]>();
  const sow = (x: number, z: number, size: number, kinds: readonly string[], sink = 0.01): void => {
    const kind = kinds[Math.floor(rand() * kinds.length)];
    if (!spots.has(kind)) spots.set(kind, []);
    spots.get(kind)?.push(spot(x, GROUND - sink, z, rand() * 6.3, size));
  };
  const [tall, low, weeds] = [
    ['grass0', 'grass1', 'grass2'],
    ['grass3', 'grass4', 'grass5'],
    ['weed0', 'weed1'],
  ];
  const pastFence = (x: number, z: number): number => Math.max(Math.abs(x - mid.x) - half.x, Math.abs(z - mid.z) - half.z);
  const inRoad = (x: number, z: number): boolean => x > yard.east - 6 && Math.abs(z + yard.gateNorth) < 3.4;

  const stones = new Set<string>();
  const short = Math.min(half.x, half.z);
  for (const { pieces, count, reach, size, isStone } of plants.field) {
    if (isStone) for (const p of pieces) stones.add(p);
    for (let i = 0; i < count; i++) {
      const a = rand() * 6.2832;
      const r = reach[0] + rand() ** 1.7 * (reach[1] - reach[0]);
      const [x, z] = [mid.x + (Math.cos(a) * r * half.x * 1.12) / short, mid.z + (Math.sin(a) * r * half.z * 1.12) / short];
      const s = size[0] + rand() * (size[1] - size[0]);
      if (pastFence(x, z) >= (isStone ? 1.6 : 0.6) && !inRoad(x, z)) sow(x, z, s, pieces, isStone ? 0.12 * s : 0.01);
    }
  }
  for (let i = 0; i < plants.byFence; i++) {
    const isLongSide = rand() * (half.x + half.z) < half.x; // long fences get more
    const u = (rand() - 0.5) * 2;
    const d = (rand() + rand() - 1.15) * 0.9;
    const sign = rand() < 0.5 ? -1 : 1;
    const [x, z] = isLongSide ? [mid.x + u * half.x, mid.z + sign * (half.z + d)] : [mid.x + sign * (half.x + d), mid.z + u * half.z];
    if (!inRoad(x, z)) sow(x, z, 0.8 + rand() * 1.4, rand() < 0.6 ? tall : low);
  }
  for (let i = 0; i < plants.weeds; i++) {
    const isByPad = i < plants.weeds * 0.44; // along the foundations, where gravel meets concrete
    let [x, z] = [mid.x + (rand() - 0.5) * (half.x * 2 - 2), mid.z + (rand() - 0.5) * (half.z * 2 - 2)];
    if (isByPad) {
      const { pad, east, north } = dishes[i % dishes.length];
      const u = (rand() - 0.5) * pad;
      const e = pad / 2 + 0.06 + rand() * 0.12;
      const [dx, dz] = [
        [u, -e],
        [e, u],
        [u, e],
        [-e, u],
      ][Math.floor(rand() * 4)];
      [x, z] = [east + dx, -north + dz];
    }
    if (dishes.some((a) => Math.max(Math.abs(x - a.east), Math.abs(z + a.north)) < a.pad / 2 + 0.03)) continue;
    if (Math.abs(x - parking.east) < parking.width / 2 && Math.abs(z + parking.north) < parking.depth / 2) continue;
    sow(x, z, 0.6 + rand() * (isByPad ? 0.8 : 1), rand() < 0.5 ? weeds : low);
  }
  for (const [kind, where] of spots) place(kind, where, stones.has(kind) ? {} : { isPlant: true, isBuried: !tall.includes(kind) && !kind.startsWith('heather') });
}
