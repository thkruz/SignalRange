/** Reads the art folder for the site3d scripts. The models are on the shared drive, not in git: --models says where. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { CableRoute } from '../src/site3d/layout/site-layout';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';

const { values } = parseArgs({ options: { again: { type: 'boolean' }, art: { type: 'string', default: 'src/private/art/equipment' }, models: { type: 'string' }, layout: { type: 'string', default: 'src/site3d/layout/vt-01.json' }, catalog: { type: 'string', default: 'src/site3d/catalog/parts-catalog.json' } } });
/** The files that the scripts write */
export const LAYOUT_FILE = values.layout;
export const CATALOG_FILE = values.catalog;
/** Overwrite a layout that is there */
export const AGAIN = values.again ?? false;
/** Has layout.json and connections.json */
export const ART = resolve(values.art);
/** Has models/ and props/ */
export const MODELS = resolve(values.models ?? values.art);

export const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

export interface ArtLayout {
  room: { width: number; depth: number; height: number };
  ops: { x: number; z: number; width: number; depth: number };
  rack: { x: number; z: number; floor: number };
  neighbors: { x: number; label: string; units: [id: string, u: number, color?: string][] }[];
  units: [id: string, u: number, tag?: string][];
  /** An open rack beside the first one */
  rack2?: { x: number; width: number; units: [id: string, u: number, tag?: string][]; mounted: ArtThing[] };
  heights: Record<string, number>;
  shelf: [id: string, x: number][];
  things: ArtThing[];
  props: ArtThing[];
  mounted: ArtThing[];
}
export interface ArtThing {
  id: string;
  at: [number, number, number];
  rot?: [number, number, number];
  tag?: string;
  spare?: string;
  stand?: boolean;
}
export interface ArtConnections {
  outside: Record<string, [name: string, where: string, model?: string]>;
  links: ([from: string, to: string, kind: string, carries: string, how?: string] & { line?: number })[];
}
export const artLayout = (): ArtLayout => readJson(join(ART, 'layout.json'));
/** The routes that the art lane drew: the waveguide follows the clamps on the wall of these */
export const artRoutes = (): readonly CableRoute[] => readJson<{ routes: CableRoute[] }>(join(ART, 'cable-routes.json')).routes;
/** Without the air ducts, which are models and no cables. A link keeps its line number: the old cable models carry it. */
export function artConnections(): ArtConnections {
  const file = readJson<ArtConnections>(join(ART, 'connections.json'));

  return { ...file, links: file.links.map((l, i) => ({ l, i })).filter(({ l }) => l[2] !== 'air').map(({ l, i }) => Object.assign(l, { line: i })) };
}

interface Gltf {
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { min: number[]; max: number[] }[];
}

/** The box around a .glb file, meters */
export function boxOf(file: string): Box3 {
  const data = readFileSync(file);
  const gltf = JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12))) as Gltf;
  const box = new Box3();
  const visit = (index: number, parent: Matrix4): void => {
    const node = gltf.nodes[index];
    const own = node.matrix
      ? new Matrix4().fromArray(node.matrix)
      : new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
    const world = parent.clone().multiply(own);
    for (const { attributes } of node.mesh === undefined ? [] : gltf.meshes[node.mesh].primitives) {
      const { min, max } = gltf.accessors[attributes.POSITION];
      box.union(new Box3(new Vector3(...min), new Vector3(...max)).applyMatrix4(world));
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const root of gltf.scenes[gltf.scene ?? 0].nodes) visit(root, new Matrix4());

  return box;
}
