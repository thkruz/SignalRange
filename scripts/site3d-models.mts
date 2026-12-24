/** Loads the packed models of the rooms in node and puts them where the game does, as plain triangles in the coordinates of the rooms. */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { RoomsFile } from '../src/cctv/indoor/furnish';
import { Body } from './site3d-body.mjs';

Object.assign(globalThis, { self: globalThis });

/** Triangles of one mesh, nine numbers each, and what it is made of */
interface Piece {
  readonly triangles: Float32Array;
  readonly material: string;
  readonly node: string;
}
type Vector = [number, number, number];
type Placed = RoomsFile['things'][number];

/** Rack unit, meters */
const U = 0.04445;
/** Writing and light on a surface: they have no body */
const FLAT = /^(?:Print|Lamp|Daylight|Led|Decal)/u;

/** The triangles of a .glb file. The pictures in it are left out: node cannot decode them. */
export async function piecesOf(path: string): Promise<Piece[]> {
  const file = readFileSync(path);
  const long = file.readUInt32LE(12);
  const json = JSON.parse(file.toString('utf8', 20, 20 + long));
  json.materials = json.materials?.map(({ name }: { name: string }) => ({ name }));
  for (const key of ['textures', 'images', 'samplers']) delete json[key];
  json.extensionsRequired = (json.extensionsRequired ?? []).filter((x: string) => !/texture/iu.test(x));
  const text = Buffer.from(JSON.stringify(json));
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]);
  const head = Buffer.from(file.subarray(0, 20));
  head.writeUInt32LE(20 + padded.length + file.length - 20 - long, 8);
  head.writeUInt32LE(padded.length, 12);
  const whole = Uint8Array.from(Buffer.concat([head, padded, file.subarray(20 + long)]));
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(whole.buffer, '');
  scene.updateMatrixWorld(true);
  const pieces: Piece[] = [];
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const position = o.geometry.getAttribute('position');
    const { index } = o.geometry;
    const triangles = new Float32Array((index?.count ?? position.count) * 3);
    const p = new THREE.Vector3();
    // Packed to integers, as src/cctv/scene/load-model.ts reads them
    const { posScale = 1, posOffset = [0, 0, 0] } = o.userData.posScale ? o.userData : (o.parent?.userData ?? {});
    const offset = new THREE.Vector3(...(posOffset as Vector));
    for (let i = 0; i < triangles.length / 3; i++) {
      p.fromBufferAttribute(position, index ? index.getX(i) : i).multiplyScalar(posScale).add(offset).applyMatrix4(o.matrixWorld).toArray(triangles, i * 3);
    }
    pieces.push({ triangles, material: (o.material as THREE.Material).name, node: (o.parent?.name || o.name).replace(/_\d+$/u, '') });
  });

  return pieces;
}

const join = (list: readonly Float32Array[]): Float32Array => {
  const all = new Float32Array(list.reduce((n, l) => n + l.length, 0));
  let at = 0;
  for (const l of list) {
    all.set(l, at);
    at += l.length;
  }

  return all;
};

/** The parts of a model that do not touch each other: a shell holds a whole room of them */
function islands({ triangles, material, node }: Piece): { triangles: Float32Array; label: string }[] {
  const count = triangles.length / 9;
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) {
      parent[r] = parent[parent[r]];
      r = parent[r];
    }

    return r;
  };
  const seen = new Map<string, number>();
  for (let i = 0; i < count * 3; i++) {
    const key = `${Math.round(triangles[i * 3] * 1e4)} ${Math.round(triangles[i * 3 + 1] * 1e4)} ${Math.round(triangles[i * 3 + 2] * 1e4)}`;
    const t = Math.floor(i / 3);
    const other = seen.get(key);
    if (other === undefined) seen.set(key, t);
    else parent[root(t)] = root(other);
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < count; t++) {
    const group = groups.get(root(t));
    if (group) group.push(t);
    else groups.set(root(t), [t]);
  }

  return [...groups.values()].map((list) => ({ triangles: join(list.map((t) => triangles.subarray(t * 9, t * 9 + 9))), label: `${node}/${material}` }));
}

/** Everything in the rooms of a station, as src/cctv/indoor/furnish.ts puts it there. `folder` has rooms.json. */
export async function roomBodies(folder: string, plan: RoomsFile = JSON.parse(readFileSync(`${folder}/rooms.json`, 'utf8'))): Promise<Body[]> {
  const own = plan.shared && new Set(plan.shared.own);
  const fileOf = (id: string): string => `${own && !own.has(id) ? folder.replace(/[^/]+\/indoor$/u, plan.shared?.from.replace(/\/$/u, '') ?? '') : folder}/${id}.glb`;
  const loaded = new Map<string, Promise<Piece[]>>();
  const load = (id: string): Promise<Piece[]> => {
    const pieces = loaded.get(id) ?? piecesOf(fileOf(id)).then((list) => list.filter((p) => !FLAT.test(p.material)));
    loaded.set(id, pieces);

    return pieces;
  };
  const bodies: Body[] = [];
  const put = async (id: string, name: string, role: Body['role'], at: Vector, rot: Vector = [0, 0, 0], isMirrored = false, stand = false): Promise<Body> => {
    const pieces = await load(id);
    const turn = new THREE.Euler(...(rot.map(THREE.MathUtils.degToRad) as Vector), 'YXZ');
    const place = new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(turn), new THREE.Vector3(isMirrored ? -1 : 1, 1, 1));
    const body = new Body(name, role, join(pieces.map((p) => p.triangles)), place);
    if (stand) return put(id, name, role, [at[0], 2 * at[1] - body.low[1], at[2]], rot, isMirrored);
    bodies.push(body);

    return body;
  };
  for (const id of ['room', 'ops-room']) {
    for (const piece of await load(`models/${id}`)) {
      for (const { triangles, label } of islands(piece)) bodies.push(new Body(`${id}:${label}`, 'shell', triangles));
    }
  }

  const { x, z, floor } = plan.rack;
  const { rack2 } = plan;
  const heightOf = (id: string): number => plan.heights[id] ?? 1;
  const fill = async (units: RoomsFile['units'], rackX: number, rack: string): Promise<void> => {
    for (const [id, u, tag] of units) {
      const y = floor + (u + heightOf(id) / 2) * U;
      await put(`models/${id}`, `${id}.${tag ?? `u${u}`}${rack}`, 'unit', [rackX, y, z]);
      if (id === 'filter-shelf') for (const [f, dx] of plan.shelf) await put(`models/${f}`, f, 'unit', [rackX + dx, y - 0.00145, z - 0.01]);
    }
  };
  const mount = async (list: readonly Placed[], rackX: number): Promise<void> => {
    for (const t of list) await put(`models/${t.id}`, t.tag ? `${t.id}.${t.tag}` : t.id, 'mounted', [rackX + t.at[0], floor + t.at[1], z + t.at[2]], t.rot);
  };
  const doors = async (rackX: number, half: number, n: number, front: string, rear: string, isClosed: boolean): Promise<void> => {
    await put(`models/${front}`, `rack-door.${n}`, 'mounted', [rackX - half, 0.045, z + 0.118], [0, isClosed ? 0 : -112, 0]);
    await put(`models/${rear}`, `rack-rear-door-right.${n}`, 'mounted', [rackX + half, 0.045, z - 1.008], [0, isClosed ? 180 : n === 1 && rack2 ? 96 : 72, 0]);
    await put(`models/${rear}`, `rack-rear-door-left.${n}`, 'mounted', [rackX - half, 0.045, z - 1.008], [0, isClosed ? 180 : n === 2 ? 264 : 288, 0], true);
  };
  await put('models/rack', 'rack-1', 'rack', [x, floor, z]);
  await fill(plan.units, x, '');
  await mount(plan.mounted, x);
  await doors(x, 0.298, 1, 'rack-door', 'rack-rear-door', false);
  if (rack2) {
    await put('models/rack-wide', 'rack-2', 'rack', [rack2.x, floor, z]);
    await fill(rack2.units, rack2.x, '.R2');
    await mount(rack2.mounted, rack2.x);
    await doors(rack2.x, 0.373, 2, 'rack-door-wide', 'rack-rear-door-wide', false);
  }
  for (const [i, n] of plan.neighbors.entries()) {
    await put('models/rack', `rack-${i + 3}`, 'rack', [n.x, floor, z]);
    await fill(n.units.map(([id, u]) => [id, u]), n.x, `.R${i + 3}`);
    await doors(n.x, 0.298, i + 3, rack2 ? 'rack-door-reserved' : 'rack-door-plain', 'rack-rear-door', true);
  }
  const count = new Map<string, number>();
  for (const t of plan.props) {
    const n = (count.get(t.id) ?? 0) + 1;
    count.set(t.id, n);
    await put(`props/${t.id}`, plan.props.filter((p) => p.id === t.id).length > 1 ? `${t.id}.${n}` : t.id, 'free', t.at, t.rot);
  }
  for (const t of plan.things) await put(`models/${t.id}`, t.tag ? `${t.id}.${t.tag}` : t.id, 'free', t.at, t.rot, false, t.stand);

  return bodies;
}
