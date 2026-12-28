/**
 * @file picker - Finds what is in front at every pixel
 * @description Draws the scene once more after the camera stops, with a number instead of a color for each thing, and reads
 * that picture back when the graphics card has finished it: to wait for the card would hold the page. Things to see through are left out. Pointing at things then costs nothing: the browser finds the
 * outline under the pointer.
 */

import * as THREE from 'three';
import { type Area, areasOf, type Claim } from './pick-areas';

/** The most pixels to look at; a larger picture is looked at with fewer */
const MOST = 2_100_000;
/** How far from a cable or a small plug a click still counts, in screen pixels */
export const REACH = 10;

/** A bit of the scene with a number of its own: a whole item, or a part of one that lies over it */
export interface Piece {
  item: string;
}

/** What the pieces of a place count for */
export interface PickRules<P extends Piece> {
  /** How a target is picked, by the kind of thing it is */
  claimOf(key: string): Claim;
  /** The place in `claims` (plus one) that a piece counts for, 0 when nobody asks for it */
  claimFor(piece: P, claims: readonly Claim[]): number;
  /** Things that can be clicked through although they are solid */
  through?(mesh: THREE.Mesh): boolean;
}

/** Shapes that are picked but not drawn: a part of a merged mesh, or a hit area larger than the thing */
export interface Layer<P extends Piece> {
  pieces: ReadonlyArray<{ piece: P; geometry: THREE.BufferGeometry /** It moves with this; without it the geometry is in world axes */; on?: THREE.Object3D }>;
  /** Which of two shapes on the same surface wins: the higher one, and any of them from the scene itself when above 0 */
  above: number;
  /** The shapes are larger than the things, so they can hide a small thing they lie over */
  larger?: boolean;
  /** Only from the places to stand, not in a close look */
  standing?: boolean;
  /** Free the geometry when the layer is replaced */
  owned?: boolean;
}

interface Asked {
  claims: Claim[];
  table: Uint16Array;
  areas: Map<string, Area>;
}

const split = (id: number): [number, number] => [(id & 255) / 255, (id >> 8) / 255];

function numbered(id: number | null, side: THREE.Side): THREE.ShaderMaterial {
  const each = id === null;

  return new THREE.ShaderMaterial({
    side,
    uniforms: { id: { value: new THREE.Vector2(...split(id ?? 0)) } },
    vertexShader: `${each ? 'attribute vec2 pick;' : 'uniform vec2 id;'} varying vec2 n; void main(){ n=${each ? 'pick' : 'id'}; vec3 transformed=position;\n#include <project_vertex>\n}`,
    fragmentShader: 'varying vec2 n; void main(){ gl_FragColor=vec4(n,0.,1.); }',
  });
}

export class Picker<P extends Piece = Piece> {
  private readonly scene_ = new THREE.Scene();
  private readonly twins_ = new Map<THREE.Mesh, THREE.Mesh>();
  private readonly pieces_: Array<P | null> = [null];
  private readonly numbers_ = new Map<string, number>();
  private readonly materials_ = new Map<string, THREE.ShaderMaterial>();
  private readonly target_ = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  private readonly skip_: ReadonlySet<THREE.Object3D>;
  private readonly layers_ = new Map<string, { layer: Layer<P>; meshes: THREE.Mesh[] }>();
  private size_ = [0, 0];
  private scale_ = 1;
  private picture_ = new Uint16Array(0);
  /** The same picture without the shapes that are larger than their things; null when there are none */
  private bare_: Uint16Array | null = null;
  /** The targets asked for last, and which of them each piece is */
  private asked_: Asked | null = null;
  private readonly areas_ = new Map<string, Asked>();

  /**
   * An object of the scene counts for the item whose name it, or the nearest group around it, has. `userData.pickAs` names
   * another item, `userData.pickEach` one for each copy of an instanced mesh, and `userData.through` leaves the object out.
   */
  constructor(
    private readonly world_: THREE.Scene,
    private readonly items_: ReadonlyMap<string, THREE.Object3D | null>,
    private readonly rules_: PickRules<P>,
    skip: readonly THREE.Object3D[] = []
  ) {
    this.skip_ = new Set(skip);
    for (const item of items_.keys()) this.number_({ item } as P);
  }

  /** Put shapes over the scene, instead of the ones this layer had */
  setLayer(name: string, layer: Layer<P>): void {
    this.removeLayer(name);
    const meshes = layer.pieces.map(({ piece, geometry, on }) => {
      const mesh = new THREE.Mesh(geometry, this.material_(this.number_(piece), THREE.DoubleSide));
      Object.assign(mesh.material, { polygonOffset: layer.above > 0, polygonOffsetFactor: -layer.above, polygonOffsetUnits: -2 * layer.above });
      mesh.renderOrder = layer.above;
      mesh.matrixAutoUpdate = false;
      Object.assign(mesh.userData, { item: this.items_.get(piece.item), on });
      this.scene_.add(mesh);

      return mesh;
    });
    this.layers_.set(name, { layer, meshes });
    this.areas_.clear();
  }

  removeLayer(name: string): void {
    const found = this.layers_.get(name);
    for (const mesh of found?.meshes ?? []) {
      mesh.removeFromParent();
      if (found?.layer.owned) mesh.geometry.dispose();
    }
    this.layers_.delete(name);
  }

  private number_(piece: P): number {
    const key = JSON.stringify(piece);
    let id = this.numbers_.get(key);
    if (id === undefined) {
      id = this.pieces_.push(piece) - 1;
      this.numbers_.set(key, id);
    }

    return id;
  }

  private itemNumber_(item: string): number {
    return this.items_.has(item) ? this.number_({ item } as P) : 0;
  }

  /** `id` null: every copy of an instanced mesh has its own number */
  private material_(id: number | null, side: THREE.Side): THREE.ShaderMaterial {
    const key = `${id}|${side}`;
    let m = this.materials_.get(key);
    if (!m) {
      m = numbered(id, side);
      this.materials_.set(key, m);
    }

    return m;
  }

  /** The numbered copies follow the scene: what is shown, where, and what was added or removed since */
  private follow_(standing: boolean): void {
    const gone = new Set(this.twins_.keys());
    const visit = (o: THREE.Object3D, item: string, given: boolean): void => {
      if (!o.visible || o.userData.through || this.skip_.has(o)) {
        return;
      }
      const as = o.userData.pickAs as string | undefined;
      const own = o.name && (this.items_.has(o.name) || (o instanceof THREE.Group && !given)) ? o.name : item;
      const name = as ?? own;
      if (o instanceof THREE.Mesh) {
        const material = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.Material;
        if (material.depthWrite && !this.rules_.through?.(o)) {
          this.twin_(o, name, material.side).visible = true;
          gone.delete(o);
        }
      }
      for (const child of o.children) visit(child, name, given || as !== undefined);
    };
    for (const twin of this.twins_.values()) twin.visible = false;
    visit(this.world_, '', false);
    for (const o of gone) {
      if (!o.parent) this.forget_(o);
    }
    for (const { layer, meshes } of this.layers_.values()) {
      for (const mesh of meshes) {
        const { item, on } = mesh.userData as { item?: THREE.Object3D | null; on?: THREE.Object3D };
        mesh.visible = (item?.visible ?? true) && (standing || !layer.standing);
        if (on) mesh.matrix.copy(on.matrixWorld);
        mesh.matrixWorldNeedsUpdate = true;
      }
    }
  }

  private forget_(o: THREE.Mesh): void {
    const twin = this.twins_.get(o);
    twin?.removeFromParent();
    if (twin?.userData.own) twin.geometry.dispose();
    this.twins_.delete(o);
  }

  private twin_(o: THREE.Mesh, item: string, side: THREE.Side): THREE.Mesh {
    const each = o instanceof THREE.InstancedMesh ? (o.userData.pickEach as readonly string[] | undefined) : undefined;
    let twin = this.twins_.get(o);
    if (twin && twin.userData.of !== o.geometry) {
      this.forget_(o);
      twin = undefined;
    }
    if (!twin) {
      if (o instanceof THREE.InstancedMesh) {
        const many = new THREE.InstancedMesh(each ? copies(o) : o.geometry, undefined, 0);
        many.instanceMatrix = o.instanceMatrix;
        twin = many;
      } else {
        twin = new THREE.Mesh(o.geometry);
      }
      twin.frustumCulled = o.frustumCulled && !(o instanceof THREE.InstancedMesh);
      twin.matrixAutoUpdate = false;
      Object.assign(twin.userData, { of: o.geometry, own: each !== undefined });
      this.twins_.set(o, twin);
      this.scene_.add(twin);
    }
    twin.material = this.material_(each ? null : this.itemNumber_(item), side);
    if (o instanceof THREE.InstancedMesh) {
      (twin as THREE.InstancedMesh).count = o.count;
      if (each) {
        const pick = twin.geometry.getAttribute('pick') as THREE.InstancedBufferAttribute;
        for (let i = 0; i < o.count; i++) pick.setXY(i, ...split(this.itemNumber_(each[i] ?? '')));
        pick.needsUpdate = true;
      }
    }
    twin.matrix.copy(o.matrixWorld);
    twin.matrixWorldNeedsUpdate = true;

    return twin;
  }

  /**
   * Look at the scene as the camera sees it now, `w` by `h` screen pixels; `standing` when it is no close look. Until the
   * promise is kept, `areas` and `seen` answer from the look before. One look at a time.
   */
  async look(renderer: THREE.WebGLRenderer, camera: THREE.Camera, w: number, h: number, standing: boolean): Promise<void> {
    const scale = Math.min(1, Math.sqrt(MOST / (w * h)));
    const [pw, ph] = [Math.round(w * scale), Math.round(h * scale)];
    this.target_.setSize(pw, ph);
    this.follow_(standing);
    const color = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    const all = this.draw_(renderer, camera);
    const larger = [...this.layers_.values()].flatMap(({ layer, meshes }) => (layer.larger ? meshes.filter((m) => m.visible) : []));
    let few: Promise<Uint8Array> | null = null;
    if (larger.length > 0) {
      for (const mesh of larger) mesh.visible = false;
      few = this.draw_(renderer, camera);
      for (const mesh of larger) mesh.visible = true;
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(color, alpha);
    const [picture, bare] = await Promise.all([all, few]);
    this.size_ = [pw, ph];
    this.scale_ = scale;
    this.picture_ = numbersIn(picture, pw, ph);
    this.bare_ = bare && numbersIn(bare, pw, ph);
    this.areas_.clear();
  }

  private draw_(renderer: THREE.WebGLRenderer, camera: THREE.Camera): Promise<Uint8Array> {
    const { width, height } = this.target_;
    renderer.setRenderTarget(this.target_);
    renderer.clear();
    renderer.render(this.scene_, camera);

    return renderer.readRenderTargetPixelsAsync(this.target_, 0, 0, width, height, new Uint8Array(width * height * 4)) as Promise<Uint8Array>;
  }

  /** The clickable area of each of these targets that is seen, as they are when they are the only ones to pick from */
  areas(keys: readonly string[]): Map<string, Area> {
    const id = keys.join();
    let found = this.areas_.get(id);
    if (!found) {
      const claims = [...new Set(keys)].map((key) => this.rules_.claimOf(key));
      const table = Uint16Array.from(this.pieces_, (p) => (p?.item ? this.rules_.claimFor(p, claims) : 0));
      const ids = claimPixels(this.picture_, table);
      const bare = this.bare_ ? claimPixels(this.bare_, table) : undefined;
      found = { claims, table, areas: areasOf(ids, this.size_[0], this.size_[1], claims, REACH * this.scale_, bare) };
      this.areas_.set(id, found);
    }
    this.asked_ = found;

    return found.areas;
  }

  /** Which of the targets asked for last is seen at a place on the picture (0..1), for checks */
  seen(x: number, y: number): string | null {
    const [w, h] = this.size_;
    const piece = this.picture_[Math.floor(y * h) * w + Math.floor(x * w)];

    return this.asked_?.claims[this.asked_.table[piece] - 1]?.key ?? null;
  }

  dispose(): void {
    for (const name of [...this.layers_.keys()]) this.removeLayer(name);
    for (const o of [...this.twins_.keys()]) this.forget_(o);
    this.target_.dispose();
    for (const m of this.materials_.values()) m.dispose();
  }
}

/** Map both visibility buffers without a callback per pixel on the frame when the camera stops. */
function claimPixels(pieces: Uint16Array, table: Uint16Array): Uint16Array {
  const ids = new Uint16Array(pieces.length);
  for (let i = 0; i < pieces.length; i++) ids[i] = table[pieces[i]];
  return ids;
}

function numbersIn(raw: Uint8Array, w: number, h: number): Uint16Array<ArrayBuffer> {
  const into = new Uint16Array(w * h);
  // The graphics card counts rows from the bottom
  for (let y = 0; y < h; y++) {
    for (let x = 0, from = (h - 1 - y) * w * 4, to = y * w; x < w; x++, from += 4, to++) into[to] = raw[from] | (raw[from + 1] << 8);
  }

  return into;
}

/** The shape of an instanced mesh with room for a number for each copy */
function copies(o: THREE.InstancedMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setIndex(o.geometry.getIndex());
  g.setAttribute('position', o.geometry.getAttribute('position'));
  g.setAttribute('pick', new THREE.InstancedBufferAttribute(new Float32Array(o.instanceMatrix.count * 2), 2));

  return g;
}
