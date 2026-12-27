import { boxUp } from '@app/site3d/cables/blocker';
import { areCablesRouted } from '@app/site3d/cables/cable-switch';
import type { StationCables } from '@app/site3d/cables/station-cables';
import { bender } from '@app/site3d/layout/shell-bend';
import type { StationSite } from '@app/site3d/sites';
import {
  Box3,
  BoxGeometry,
  type BufferGeometry,
  DoubleSide,
  Group,
  HalfFloatType,
  HemisphereLight,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Mesh,
  type MeshLambertMaterial,
  MeshStandardMaterial,
  type Object3D,
  OrthographicCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  type Texture,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeAlike } from '../scene/alike';
import { isMesh, loadModel } from '../scene/load-model';
import { useBounce } from './bounce-light';
import { joinMeshes } from './join-meshes';
import { LiveParts } from './live-parts';
import { type BakedUniforms, bakedMaterial, createMaterials, type Materials, ownPaint, roomMaterial } from './materials';
import { type Place, placesOf, stand } from './places';
import { type Pace, prepare } from './prepare';
import { reshapeShell } from './reshape-shell';
import { RoomFiles } from './room-files';
import { ROOM_DOOR, SITE } from './room-plan';
import { RoomUnit } from './room-unit';
import { roundEdges } from './round-edges';
import { removeWhiteboard } from './shell-without';
import type { UnitState } from './unit-behavior';
import { addUnitLetter } from './unit-letter';
import { makeUtcClock } from './utc-clock';
import { handOf, WallClock } from './wall-clock';

type Vector = [number, number, number];

/**
 * rooms.json, which pack-indoor.mjs in the art folder writes beside the models: what the station's files are and how they
 * look. Where things stand is in the layout; the file may still have fields for that, which nothing reads.
 */
export interface RoomsFile {
  /** bounce.bin is there: the light that these rooms throw back */
  hasBounce?: boolean;
  /** Every packed prop, also those that stand nowhere yet: what the level editor can add */
  library?: string[];
  states: Record<string, UnitState>;
  models: string[];
  prints: string[];
  surfaces: string[];
  textures: string[];
  white: Record<string, number>;
  /** The view outside the window in the light pictures, by day and by night. Without it, the light is one summer's day with a sun patch, as at Vermont. */
  baked?: { day: { view: Vector }; night: { view: Vector; white: Record<string, number> } };
  /** Files in `own` (`models/room`) are in this station's folder, all others in the folder `from` beside it */
  shared?: SharedFiles;
}

export interface SharedFiles {
  from: string;
  own: string[];
  /** The same for the folder `from`, when that shares too */
  shared?: SharedFiles;
}

export interface Furnished {
  object: Group;
  /** The light that the rooms throw back is measured, and the shaders have it */
  hasBounce?: boolean;
  /** Equipment with lamps, screens or switches */
  live: RoomUnit[];
  /** Draws the lamps, keys and switches of `live` */
  parts?: LiveParts;
  clock: WallClock;
  /** The red clock of the operations room, one of `live` */
  utcClock?: RoomUnit;
  materials: Materials;
  /** Flat things that contact shading would draw as solid cards */
  overlays: Object3D[];
  /** The cables, when they are not part of the room models */
  cables?: StationCables;
}

/** Rack unit, meters */
const U = 0.04445;
const RACK_WIDTH = 0.4826;
/** Between the upper and the lower side panel of a rack, above its first unit, meters */
const PANEL_JOINT = 0.9415;
/** These shine or are clear, so there is no light to look up for them */
export const UNBAKED = new Set(['Lamp', 'Daylight', 'Glass', 'WarmLamp', 'SoftLamp', 'Window']);

const once = <T>(make: (id: string) => Promise<T>): ((id: string) => Promise<T>) => {
  const made = new Map<string, Promise<T>>();

  return (id) => {
    const known = made.get(id) ?? make(id);
    made.set(id, known);

    return known;
  };
};

/** Loads both rooms and puts everything where the layout says */
export async function furnish(renderer: WebGLRenderer, base: string, uniforms: BakedUniforms, pace: Pace, of: string | StationSite = base): Promise<Furnished> {
  const files = await RoomFiles.open(base, of);
  const site = SITE;
  const { plan } = files;
  files.useBake(uniforms);
  const bounce = await files.bounce();
  if (bounce) useBounce(uniforms, bounce);
  const { layout, catalog } = files;
  const places = placesOf(layout, catalog, plan.library);
  const isRouted = !site.hasModeledCables || areCablesRouted(document.cookie);
  const materials = await createMaterials(files.url, plan.textures, plan.surfaces, uniforms, renderer.capabilities.getMaxAnisotropy());

  // Rooms with the full look also have rounder models; the rooms themselves are flat, and their light pictures large
  const load = async (path: string): Promise<Group> => {
    const m = await loadModel(files.url(path));
    if (!bounce || /room\.glb$/u.test(path)) return m;
    const done = new Map<BufferGeometry, BufferGeometry>();
    m.traverse((o) => {
      if (!isMesh(o)) return;
      const round = done.get(o.geometry) ?? roundEdges(o.geometry);
      done.set(o.geometry, round);
      o.geometry = round;
    });
    await pace.rest();

    return m;
  };
  const model = once((id) => load(`models/${id}.glb`));
  const wardrobe = once(async (id): Promise<Materials> => {
    const own = { ...materials, ...ownPaint(id, materials, uniforms) };
    const light = await files.light(id);
    if (light) for (const [name, m] of Object.entries(materials)) if (!UNBAKED.has(name)) own[name] = bakedMaterial(m, uniforms, light, m.metalness > 0 || !m.map);
    const print = await files.print(id, uniforms);
    if (print) own.Print = print;

    return own;
  });
  const create = async (id: string): Promise<RoomUnit> => {
    const [m, own] = await Promise.all([model(id), wardrobe(id)]);
    const copy = m.clone(true);
    if (id === 'room') removeWhiteboard(copy);
    const bend = bender(site.rooms, id === 'room' ? 'equipment' : id === 'ops-room' ? 'operations' : '');
    if (bend) reshapeShell(copy, bend);

    return new RoomUnit(id, copy, own);
  };
  const prop = once(async (id) => {
    const p = await load(`props/${id}.glb`);
    p.traverse((o) => {
      if (!isMesh(o)) return;
      o.castShadow = o.receiveShadow = true;
      const m = o.material as MeshStandardMaterial;
      if (m.transparent && !/glass/iu.test(m.name))
        Object.assign(m, { transparent: false, alphaTest: 0.45, side: DoubleSide }); // leaves
      else if (m.transparent) m.side = DoubleSide; // as all other glass here, or a pane would need a shader program of its own
      roomMaterial(m, uniforms);
    });

    return p;
  });

  const pictures = standIns(renderer, create, pace);
  // Load side by side, then place in order
  const things = places.items.filter((i) => !i.isProp);
  const models = new Set([...places.shells, ...places.frames, ...places.units, ...places.closed, ...things].map((p) => p.model));
  if (!isRouted) for (const id of ['ops-cables', 'rack-cables']) models.add(id);
  await Promise.all([...[...models].map((id) => Promise.all([model(id), wardrobe(id)])), ...[...new Set(places.items.filter((i) => i.isProp).map((i) => i.model))].map(prop)]);

  const stage = new Group();
  const units: RoomUnit[] = [];
  const put = async (place: Place): Promise<RoomUnit> => {
    const e = await create(place.model);
    stand(e, place);
    stage.add(e);
    units.push(e);
    await pace.rest();

    return e;
  };
  const name = (e: RoomUnit, key: string): void => {
    e.key = key;
    if (plan.states[key]) e.setState(plan.states[key]);
  };
  for (const shell of places.shells) await put(shell);
  for (const unit of places.units) {
    const e = await put(unit);
    name(e, unit.name);
    addUnitLetter(e);
  }
  for (const frame of places.frames) await put(frame);
  if (!isRouted) {
    const ops = places.shells.find((s) => s.model === 'ops-room');
    if (ops) await put({ ...ops, model: 'ops-cables' });
    await put({ ...places.frames[0], model: 'rack-cables' });
  }
  // The rail behind the joint of the side panels, without which the light of the room shows through the rack
  if (bounce) {
    for (const frame of places.frames.filter((f) => f.model === 'rack')) {
      const rack = new Group();
      for (const side of [-1, 1]) {
        const rail = new Mesh(new BoxGeometry(0.002, 0.05, 1.01), materials.PanelBlack);
        rail.position.set(side * 0.2965, PANEL_JOINT, -0.445);
        rail.castShadow = rail.receiveShadow = true;
        rack.add(rail);
      }
      stand(rack, frame);
      stage.add(rack);
    }
  }
  for (const unit of places.closed) {
    const e = await pictures.create(unit.model, unit.height, unit.color);
    stand(e, unit);
    stage.add(e);
  }
  pictures.finish();
  let utcClock: RoomUnit | undefined;
  if (places.shells.some((s) => s.model === 'ops-room')) {
    utcClock = makeUtcClock(materials, bender(site.rooms, 'operations') ?? undefined);
    stage.add(utcClock);
    units.push(utcClock);
  }
  const hands: Object3D[] = [];
  for (const item of places.items) {
    if (!item.isProp) {
      name(await put(item), item.name);
      continue;
    }
    const e = (await prop(item.model)).clone(true);
    stand(e, item);
    stage.add(e);
    e.traverse((o) => {
      if (handOf(o.name)) hands.push(o);
    });
  }

  stage.updateMatrixWorld(true);
  const still = new Set<Mesh>();
  stage.traverse((o) => {
    if (isMesh(o)) still.add(o);
  });
  for (const m of units.flatMap((u) => u.moving)) still.delete(m);
  for (const hand of hands) hand.traverse((o) => still.delete(o as Mesh));
  const roomOf = (at: Vector3): string => (at.x < ROOM_DOOR.x ? 'operations' : 'equipment');
  const joined = await joinMeshes([...still], roomOf, pace);
  for (const m of still) m.removeFromParent();
  for (const m of joined) {
    boxUp(m.geometry);
    await pace.rest();
  }
  const live = units.filter((u) => u.isLive);
  for (const u of units) if (!u.isLive) u.removeFromParent();
  const object = new Group();
  const parts = new LiveParts(
    live.flatMap((u) => u.moving),
    roomOf
  );
  object.add(...joined, ...live, parts.group);
  const clock = new WallClock();
  for (const hand of hands) clock.add(hand, object);
  const overlays: Object3D[] = [];
  object.traverse((o) => {
    if (o.userData.isOverlay) overlays.push(o);
  });

  if (!isRouted) return { object, hasBounce: !!bounce, live, parts, clock, utcClock, materials, overlays };
  const { StationCables: Cables } = await import('@app/site3d/cables/station-cables');
  const choices = await site.choices();
  await pace.rest();
  const start = performance.now();
  const cables = new Cables(layout, choices, materials, (m) => roomMaterial(m as MeshStandardMaterial, uniforms, true), bounce ? roundEdges : undefined);
  performance.measure('station-room:cables', { start, end: performance.now() });
  object.add(cables.meshes.group);
  await pace.rest();

  return { object, hasBounce: !!bounce, live, parts, clock, utcClock, materials, overlays, cables };
}

/** The studio of three.js, drawn with one program where it would take three. It is used for one picture. */
function plainStudio(): RoomEnvironment {
  const studio = new RoomEnvironment();
  for (const o of [...studio.children]) {
    if (!isMesh(o)) continue;
    const { emissive, emissiveIntensity } = o.material as MeshLambertMaterial;
    const isLamp = emissiveIntensity > 1;
    o.material = new MeshStandardMaterial({ color: isLamp ? '#000000' : '#ffffff', emissive, emissiveIntensity, side: DoubleSide });
    if (!(o instanceof InstancedMesh)) continue;
    studio.remove(o);
    for (let i = 0; i < o.count; i++) {
      const box = new Mesh(o.geometry, o.material);
      o.getMatrixAt(i, box.matrix);
      box.matrix.decompose(box.position, box.quaternion, box.scale);
      studio.add(box);
    }
  }

  return studio;
}

/** Units in the neighboring cabinets are seen only through a closed perforated door, so a box with pictures will do */
function standIns(
  renderer: WebGLRenderer,
  create: (id: string) => Promise<RoomUnit>,
  pace: Pace
): { create(id: string, units: number, color?: string): Promise<Group>; finish(): void } {
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const studio = plainStudio();
  const reflections = pmrem.fromScene(studio, 0.04);
  scene.environment = reflections.texture;
  scene.environmentIntensity = 0.55;
  scene.add(new HemisphereLight('#ffffff', '#9a9a9a', 1.7));
  const eye = new OrthographicCamera();
  const canvas = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  const take = (height: number, side: 1 | -1): Texture => {
    const target = new WebGLRenderTarget(512, Math.max(48, Math.round((512 * height) / RACK_WIDTH)), {
      type: HalfFloatType,
      samples: 4,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      anisotropy: 8,
    });
    const camera = new OrthographicCamera(-RACK_WIDTH / 2, RACK_WIDTH / 2, height / 2, -height / 2, 0.01, 3);
    camera.position.z = side * 1.5;
    if (side < 0) camera.rotation.y = Math.PI;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);

    return target.texture;
  };
  const dark = new MeshStandardMaterial({ color: '#2c2f33', roughness: 0.6 });
  const painted = once(async (color) => new MeshStandardMaterial({ color, roughness: 0.5 }));
  const shot = once(async (key) => {
    const [id, units] = key.split(' ');
    const unit = await create(id);
    const height = Number(units) * U - 0.001;
    if (id === 'gpsdo') unit.setState({ hasTime: false });
    unit.tick(0);
    makeAlike(unit);
    await prepare(renderer, unit, eye, scene, canvas, pace);
    scene.add(unit);
    const depth = Math.max(0.02, -new Box3().setFromObject(unit).min.z);
    const [front, rear] = ([1, -1] as const).map((side) => {
      const map = take(height, side);

      return new MeshStandardMaterial({ map, roughness: 0.55, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.05 });
    });
    scene.remove(unit);
    const face = new PlaneGeometry(RACK_WIDTH - 0.002, height);

    return {
      box: new BoxGeometry(RACK_WIDTH - 0.002, height, depth).translate(0, 0, 0.004 - depth / 2),
      faces: [
        { geometry: face.clone().translate(0, 0, 0.0045), material: front },
        { geometry: face.rotateY(Math.PI).translate(0, 0, 0.0035 - depth), material: rear },
      ],
    };
  });

  return {
    create: async (id, units, color) => {
      const { box, faces } = await shot(`${id} ${units}`);
      const group = new Group();
      group.add(new Mesh(box, color ? await painted(color) : dark));
      if (!color) group.add(...faces.map(({ geometry, material }) => new Mesh(geometry, material)));
      for (const o of group.children) o.castShadow = o.receiveShadow = true;

      return group;
    },
    finish: () => {
      reflections.dispose();
      studio.dispose();
      canvas.dispose();
      pmrem.dispose();
    },
  };
}
