import { areCablesRouted } from '@app/site3d/cables/cable-switch';
import type { StationCables } from '@app/site3d/cables/station-cables';
import {
  Box3,
  BoxGeometry,
  type BufferGeometry,
  DoubleSide,
  Group,
  HalfFloatType,
  HemisphereLight,
  LinearMipmapLinearFilter,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  OrthographicCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  type Texture,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { isMesh, loadModel } from '../scene/load-model';
import { useBounce } from './bounce-light';
import { joinMeshes } from './join-meshes';
import { type BakedUniforms, bakedMaterial, createMaterials, type Materials, roomMaterial } from './materials';
import { type Pace, prepare } from './prepare';
import { RoomFiles } from './room-files';
import { ROOM_DOOR, SITE } from './room-plan';
import { RoomUnit } from './room-unit';
import { roundEdges } from './round-edges';
import type { UnitState } from './unit-behavior';
import { addUnitLetter } from './unit-letter';
import { WallClock } from './wall-clock';

type Vector = [number, number, number];
interface Thing {
  id: string;
  at: Vector;
  rot?: Vector;
  tag?: string;
  spare?: string;
  stand?: boolean;
}

/** rooms.json, which pack-indoor.mjs in the art folder writes beside the models */
export interface RoomsFile {
  /** bounce.bin is there: the light that these rooms throw back */
  hasBounce?: boolean;
  rack: { x: number; z: number; floor: number };
  neighbors: { x: number; units: [id: string, u: number, color?: string][] }[];
  units: [id: string, u: number, tag?: string][];
  /** The wider rack with the amplifiers, on the same line and floor. Rooms packed before it was built have none. */
  rack2?: { x: number; units: [id: string, u: number, tag?: string][]; mounted: Thing[] };
  heights: Record<string, number>;
  shelf: [id: string, x: number][];
  things: Thing[];
  props: Thing[];
  /** Every packed prop, also those that stand nowhere yet: what the level editor can add */
  library?: string[];
  mounted: Thing[];
  states: Record<string, UnitState>;
  models: string[];
  prints: string[];
  surfaces: string[];
  textures: string[];
  white: Record<string, number>;
  /** The view outside the window in the light pictures, by day and by night. Without it, the light is one summer's day with a sun patch, as at Vermont. */
  baked?: { day: { view: Vector }; night: { view: Vector; white: Record<string, number> } };
  /** Files in `own` (`models/room`) are in this station's folder, all others in the folder `from` beside it */
  shared?: { from: string; own: string[] };
}

export interface Furnished {
  object: Group;
  /** The light that the rooms throw back is measured, and the shaders have it */
  hasBounce?: boolean;
  /** Equipment with lamps, screens or switches */
  live: RoomUnit[];
  clock: WallClock;
  materials: Materials;
  /** Flat things that contact shading would draw as solid cards */
  overlays: Object3D[];
  /** The cables, when they are not part of the room models */
  cables?: StationCables;
}

/** The models that the routed cables replace */
const CABLE_MODELS = ['ops-cables', 'rack-cables'];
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

const turn = (o: Object3D, [x, y, z]: Vector): void => {
  o.rotation.set(MathUtils.degToRad(x), MathUtils.degToRad(y), MathUtils.degToRad(z), 'YXZ');
};

/** Loads both rooms and puts everything where the plan says */
export async function furnish(renderer: WebGLRenderer, base: string, uniforms: BakedUniforms, pace: Pace): Promise<Furnished> {
  const files = await RoomFiles.open(base);
  const site = SITE;
  const { plan } = files;
  files.useBake(uniforms);
  const bounce = await files.bounce();
  if (bounce) useBounce(uniforms, bounce);
  const { rack2 } = plan;
  // Vermont's layout with the routes is of the room with the amplifier rack; a station without fixed cables is always routed
  const isRouted = site.hasModeledCables ? !!rack2 && areCablesRouted(document.cookie) : true;
  const models = isRouted ? plan.models.filter((id) => !CABLE_MODELS.includes(id)) : plan.models;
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
    const own = { ...materials };
    const light = await files.light(id);
    if (light) for (const [name, m] of Object.entries(materials)) if (!UNBAKED.has(name)) own[name] = bakedMaterial(m, uniforms, light, m.metalness > 0 || !m.map);
    const print = await files.print(id, uniforms);
    if (print) own.Print = print;

    return own;
  });
  const create = async (id: string): Promise<RoomUnit> => {
    const [m, own] = await Promise.all([model(id), wardrobe(id)]);

    return new RoomUnit(id, m.clone(true), own);
  };
  const prop = once(async (id) => {
    const p = await load(`props/${id}.glb`);
    p.traverse((o) => {
      if (!isMesh(o)) return;
      o.castShadow = o.receiveShadow = true;
      const m = o.material as MeshStandardMaterial;
      if (m.transparent && !/glass/iu.test(m.name)) Object.assign(m, { transparent: false, alphaTest: 0.45, side: DoubleSide }); // leaves
      roomMaterial(m, uniforms);
    });

    return p;
  });

  const pictures = standIns(renderer, create, pace);
  // Load side by side, then place in order
  await Promise.all([...models.map((id) => Promise.all([model(id), wardrobe(id)])), ...[...new Set(plan.props.map((t) => t.id))].map(prop)]);

  const stage = new Group();
  const units: RoomUnit[] = [];
  const put = async (id: string, x: number, y: number, z: number, turnDeg = 0): Promise<RoomUnit> => {
    const e = await create(id);
    e.position.set(x, y, z);
    e.rotation.y = MathUtils.degToRad(turnDeg);
    stage.add(e);
    units.push(e);
    await pace.rest();

    return e;
  };
  const name = (e: RoomUnit, tag?: string): void => {
    e.key = tag ? `${e.name}.${tag}` : e.name;
    if (plan.states[e.key]) e.setState(plan.states[e.key]);
  };
  for (const id of ['room', 'ops-room', ...(isRouted ? [] : ['ops-cables'])]) await put(id, 0, 0, 0);
  const { x, z, floor } = plan.rack;
  const heightOf = (id: string): number => plan.heights[id] ?? 1;
  for (const [id, u, tag] of plan.units) {
    const e = await put(id, x, floor + (u + heightOf(id) / 2) * U, z);
    name(e, tag);
    addUnitLetter(e);
    if (id === 'filter-shelf') for (const [f, dx] of plan.shelf) name(await put(f, x + dx, e.position.y - 0.00145, z - 0.01));
  }
  for (const [id, u, tag] of rack2?.units ?? []) {
    const e = await put(id, rack2?.x ?? 0, floor + (u + heightOf(id) / 2) * U, z);
    name(e, tag);
    addUnitLetter(e);
  }
  for (const [list, rx] of [
    [plan.mounted, x],
    [rack2?.mounted ?? [], rack2?.x ?? 0],
  ] as const) {
    for (const t of list) {
      const e = await put(t.id, rx + t.at[0], floor + t.at[1], z + t.at[2]);
      turn(e, t.rot ?? [0, 0, 0]);
      name(e, t.tag);
    }
  }
  if (rack2) {
    await put('rack-wide', rack2.x, floor, z);
    await put('rack-door-wide', rack2.x - 0.373, 0.045, z + 0.118, -112);
    await put('rack-rear-door-wide', rack2.x + 0.373, 0.045, z - 1.008, 72);
    // This leaf and the one of the cabinet beside it lean away from each other: opened wider they would cross
    (await put('rack-rear-door-wide', rack2.x - 0.373, 0.045, z - 1.008, 264)).scale.x = -1;
  }
  if (!isRouted) await put('rack-cables', x, floor, z);
  for (const [i, rx] of [x, ...plan.neighbors.map((n) => n.x)].entries()) {
    await put('rack', rx, floor, z);
    const [front, back] = [z + 0.118, z - 1.008];
    await put(i ? (rack2 ? 'rack-door-reserved' : 'rack-door-plain') : 'rack-door', rx - 0.298, 0.045, front, i ? 0 : -112);
    await put('rack-rear-door', rx + 0.298, 0.045, back, i ? 180 : rack2 ? 96 : 72);
    (await put('rack-rear-door', rx - 0.298, 0.045, back, i ? 180 : 288)).scale.x = -1;
  }
  // The rail behind the joint of the side panels, without which the light of the room shows through the rack
  if (bounce) {
    for (const side of [-1, 1]) {
      const rail = new Mesh(new BoxGeometry(0.002, 0.05, 1.01), materials.PanelBlack);
      rail.position.set(x + side * 0.2965, floor + PANEL_JOINT, z - 0.445);
      rail.castShadow = rail.receiveShadow = true;
      stage.add(rail);
    }
  }
  for (const n of plan.neighbors) {
    for (const [id, u, color] of n.units) {
      const e = await pictures.create(id, heightOf(id), color);
      e.position.set(n.x, floor + (u + heightOf(id) / 2) * U, z);
      stage.add(e);
    }
  }
  pictures.finish();
  const hands: Object3D[] = [];
  for (const t of plan.props) {
    const e = (await prop(t.id)).clone(true);
    e.position.set(...t.at);
    turn(e, t.rot ?? [0, 0, 0]);
    stage.add(e);
    e.traverse((o) => {
      if (t.id === 'clock' && o.name.endsWith('_hand')) hands.push(o);
    });
  }
  for (const t of plan.things) {
    const e = await put(t.id, ...t.at);
    turn(e, t.rot ?? [0, 0, 0]);
    name(e, t.tag);
    if (t.spare) e.key = `spare:${t.spare}`;
    e.updateMatrixWorld(true);
    if (t.stand) e.position.y += t.at[1] - new Box3().setFromObject(e).min.y; // stands on its table
  }

  stage.updateMatrixWorld(true);
  const still = new Set<Mesh>();
  stage.traverse((o) => {
    if (isMesh(o)) still.add(o);
  });
  for (const m of units.flatMap((u) => u.moving)) still.delete(m);
  for (const hand of hands) hand.traverse((o) => still.delete(o as Mesh));
  const joined = await joinMeshes([...still], (at) => (at.x < ROOM_DOOR.x ? 'operations' : 'equipment'), pace);
  for (const m of still) m.removeFromParent();
  const live = units.filter((u) => u.isLive);
  for (const u of units) if (!u.isLive) u.removeFromParent();
  const object = new Group();
  object.add(...joined, ...live);
  const clock = new WallClock();
  for (const hand of hands) clock.add(hand, object);
  const overlays: Object3D[] = [];
  object.traverse((o) => {
    if (o.userData.isOverlay) overlays.push(o);
  });

  if (!isRouted) return { object, hasBounce: !!bounce, live, clock, materials, overlays };
  const { StationCables: Cables } = await import('@app/site3d/cables/station-cables');
  const [layout, choices] = await Promise.all([site.layout(), site.choices()]);
  await pace.rest();
  const start = performance.now();
  const cables = new Cables(layout, choices, materials, (m) => roomMaterial(m as MeshStandardMaterial, uniforms, true), bounce ? roundEdges : undefined);
  performance.measure('station-room:cables', { start, end: performance.now() });
  object.add(cables.meshes.group);
  await pace.rest();

  return { object, hasBounce: !!bounce, live, clock, materials, overlays, cables };
}

/** Units in the neighboring cabinets are seen only through a closed perforated door, so a box with pictures will do */
function standIns(
  renderer: WebGLRenderer,
  create: (id: string) => Promise<RoomUnit>,
  pace: Pace
): { create(id: string, units: number, color?: string): Promise<Group>; finish(): void } {
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const studio = new RoomEnvironment();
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
