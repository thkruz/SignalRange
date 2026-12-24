/** Loads the packed models of the rooms in node and puts them where the game does, as plain triangles in the coordinates of the rooms. */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { RoomsFile } from '../src/cctv/indoor/furnish';
import { placesOf, stand } from '../src/cctv/indoor/places';
import { reshapeShell } from '../src/cctv/indoor/reshape-shell';
import type { Pose } from '../src/site3d/layout/pose';
import { type Bend, bender } from '../src/site3d/layout/shell-bend';
import type { PartsCatalog, SiteLayout } from '../src/site3d/layout/site-layout';
import { Body } from './site3d-body.mjs';

Object.assign(globalThis, { self: globalThis });

/** Triangles of one mesh, nine numbers each, and what it is made of */
interface Piece {
  readonly triangles: Float32Array;
  readonly material: string;
  readonly node: string;
}

const catalog = JSON.parse(readFileSync('src/site3d/catalog/parts-catalog.json', 'utf8')) as PartsCatalog;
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
    const offset = new THREE.Vector3(...(posOffset as [number, number, number]));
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

/** With the walls where the layout has them */
function bentPiece(piece: Piece, bend: Bend): Piece {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(piece.triangles, 3)));
  reshapeShell(mesh, bend);

  return { ...piece, triangles: mesh.geometry.getAttribute('position').array as Float32Array };
}

/** Everything in the rooms of a station by its key in the layout, as src/cctv/indoor/furnish.ts puts it there. `folder` has rooms.json. */
export async function roomBodies(folder: string, layout: SiteLayout): Promise<Body[]> {
  const plan: RoomsFile = JSON.parse(readFileSync(`${folder}/rooms.json`, 'utf8'));
  const fileOf = (id: string): string => {
    let from = folder;
    for (let { shared } = plan; shared && !shared.own.includes(id); { shared } = shared) from = folder.replace(/[^/]+\/indoor$/u, shared.from.replace(/\/$/u, ''));

    return `${from}/${id}.glb`;
  };
  const loaded = new Map<string, Promise<Piece[]>>();
  const load = (id: string): Promise<Piece[]> => {
    const pieces = loaded.get(id) ?? piecesOf(fileOf(id)).then((list) => list.filter((p) => !FLAT.test(p.material)));
    loaded.set(id, pieces);

    return pieces;
  };
  const bodies: Body[] = [];
  const put = async (id: string, name: string, role: Body['role'], pose: Pose): Promise<void> => {
    const at = new THREE.Object3D();
    stand(at, pose);
    at.updateMatrix();
    bodies.push(new Body(name, role, join((await load(id)).map((p) => p.triangles)), at.matrix));
  };
  const places = placesOf(layout, catalog, plan.library);
  for (const { model } of places.shells) {
    const bend = bender(layout.shape, layout.rooms.find((r) => r.shell === model)?.id ?? '');
    for (const piece of await load(`models/${model}`)) {
      for (const { triangles, label } of islands(bend ? bentPiece(piece, bend) : piece)) bodies.push(new Body(`${model}:${label}`, 'shell', triangles));
    }
  }
  for (const [i, frame] of places.frames.entries()) await put(`models/${frame.model}`, layout.racks[i].id, 'rack', frame);
  for (const unit of [...places.units, ...places.closed]) await put(`models/${unit.model}`, unit.part, 'unit', unit);
  // What a rack or a unit carries hangs on it; everything else has to stand on something
  const racked = new Set(layout.racks.flatMap((r) => [r.id, ...r.units.map((u) => u.part)]));
  for (const [i, item] of places.items.entries()) {
    const { part, on } = layout.items[i];
    await put(`${item.isProp ? 'props' : 'models'}/${item.model}`, part, on !== undefined && racked.has(on) ? 'mounted' : 'free', item);
  }

  return bodies;
}
