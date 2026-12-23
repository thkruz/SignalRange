/**
 * @file picker - Finds what is in front at every pixel
 * @description Draws the scene once more after the camera stops, with a number instead of a color for each thing, and reads
 * that picture back. Nets, ropes, plants and clear sheets are left out. Pointing at things then costs nothing: the browser
 * finds the outline under the pointer.
 */

import * as THREE from 'three';
import { CONNECTIONS, CORD_ITEMS, type Cord, type CordPiece } from './connectors';
import { type Area, areasOf, type Claim } from './pick-areas';
import type { Vec3 } from './projection';
import { cordKey, TARGETS } from './site3d-map';

/** The most pixels to look at; a larger picture is looked at with fewer */
const MOST = 2_100_000;
/** How far from a cable or a small plug a click still counts, in screen pixels */
export const REACH = 10;

const CORD = cordKey('');

interface Piece {
  item: string;
  connector?: string;
  cord?: Cord;
}

function numbered(id: number, side: THREE.Side): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side,
    uniforms: { id: { value: id / 255 } },
    vertexShader: 'void main(){ vec3 transformed=position;\n#include <project_vertex>\n}',
    fragmentShader: 'uniform float id; void main(){ gl_FragColor=vec4(id,0.,0.,1.); }',
  });
}

/** How a target is picked, by the kind of thing it is */
export function claimOf(key: string): Claim {
  if (key.startsWith(CORD)) {
    return { key, kind: 'cable' };
  }
  const anchor = TARGETS[key];
  if ('cable' in anchor) {
    return { key, kind: 'cable' };
  }
  const connection = CONNECTIONS[key];

  return connection ? { key, kind: 'plug', over: [connection.device, key.split(':')[0], cordKey(key)] } : { key, kind: 'exact' };
}

/** The place in `claims` (plus one) that a piece of the scene counts for, 0 when nobody asks for it */
export function claimFor(piece: Piece, claims: readonly Claim[]): number {
  const own = claims.findIndex((c) => c.key === piece.connector);
  if (piece.connector && own >= 0) {
    return own + 1;
  }
  const cord = piece.cord ?? CORD_ITEMS[piece.item] ?? (piece.connector ? { plugs: [piece.connector], things: [] } : null);
  if (cord) {
    // The plug that comes first among the claims: those of the close-up itself are ahead of the ones that only pass by
    const plug = claims.findIndex((c) => c.key.startsWith(CORD) && cord.plugs.includes(c.key.slice(CORD.length)));
    const thing = plug >= 0 ? plug : (cord.things.map((t) => claims.findIndex((c) => c.key === cordKey(t))).find((i) => i >= 0) ?? -1);
    if (thing >= 0) {
      return thing + 1;
    }
  }

  return (
    claims.findIndex(({ key }) => {
      if (key.startsWith(CORD)) {
        return false;
      }
      const anchor = TARGETS[key];
      if ('parts' in anchor) {
        return anchor.parts.includes(piece.item) || (anchor.also?.includes(piece.item) ?? false);
      }
      if ('cable' in anchor) {
        return piece.item === anchor.cable || piece.item === `${anchor.cable}-inside`;
      }

      return 'corners' in anchor && piece.item === key;
    }) + 1
  );
}

export class Picker {
  private readonly scene_ = new THREE.Scene();
  private readonly twins_ = new Map<THREE.Mesh, THREE.Mesh>();
  private readonly pieces_: Piece[] = [{ item: '' }];
  private readonly materials_ = new Map<string, THREE.ShaderMaterial>();
  private readonly target_ = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  private readonly skip_: Set<THREE.Object3D>;
  private readonly door_: THREE.Mesh | null;
  private size_ = [0, 0];
  private scale_ = 1;
  private numbers_ = new Uint8Array(0);
  /** The targets asked for last, and which of them each piece is */
  private asked_: { claims: Claim[]; table: Uint8Array; areas: Map<string, Area> } | null = null;
  private readonly areas_ = new Map<string, { claims: Claim[]; table: Uint8Array; areas: Map<string, Area> }>();

  /** `connectors` are the pieces of each connection by model; `door` is the sheet across the tent door */
  constructor(
    private readonly world_: THREE.Scene,
    private readonly items_: ReadonlyMap<string, THREE.Object3D>,
    skip: readonly THREE.Object3D[],
    connectors: ReadonlyMap<string, ReadonlyMap<string, THREE.BufferGeometry>>,
    cords: readonly CordPiece[],
    door: readonly Vec3[] | null
  ) {
    this.skip_ = new Set(skip);
    for (const name of items_.keys()) this.number_({ item: name });
    this.setCords(cords);
    for (const [connector, found] of connectors) this.setConnector(connector, found);
    this.door_ = door
      ? new THREE.Mesh(
          new THREE.BufferGeometry().setFromPoints([0, 1, 2, 2, 1, 3].map((i) => new THREE.Vector3(...door[i]))),
          this.material_(this.number_({ item: 'door' }), THREE.DoubleSide)
        )
      : null;
    if (this.door_) this.scene_.add(this.door_);
  }

  /** The pieces of one connection by model, instead of the ones it had (a plug that is out is somewhere else) */
  setConnector(connector: string, found: ReadonlyMap<string, THREE.BufferGeometry>): void {
    for (const mesh of this.scene_.children.filter((c) => c.userData.connector === connector)) mesh.removeFromParent();
    for (const [item, geometry] of found) this.over_({ item, connector }, geometry, 2);
    this.areas_.clear();
  }

  /** The cords in the shared wiring, instead of the ones there were */
  setCords(cords: readonly CordPiece[]): void {
    for (const mesh of this.scene_.children.filter((c) => c.userData.cord)) {
      mesh.removeFromParent();
      (mesh as THREE.Mesh).geometry.dispose();
    }
    for (const { item, geometry, plugs, things } of cords) this.over_({ item, cord: { plugs, things } }, geometry, 1);
    this.areas_.clear();
  }

  /** Same surface as the model it was taken from: a hair closer, so that it wins; a plug wins from its cord */
  private over_(piece: Piece, geometry: THREE.BufferGeometry, by: number): void {
    const mesh = new THREE.Mesh(geometry, this.material_(this.number_(piece), THREE.DoubleSide));
    Object.assign(mesh.material, { polygonOffset: true, polygonOffsetFactor: -by, polygonOffsetUnits: -2 * by });
    mesh.renderOrder = by;
    Object.assign(mesh.userData, { connector: piece.connector, cord: piece.cord, item: this.items_.get(piece.item) });
    this.scene_.add(mesh);
  }

  private number_(piece: Piece): number {
    const known = this.pieces_.findIndex((p) => p.item === piece.item && p.connector === piece.connector && p.cord?.plugs.join() === piece.cord?.plugs.join());

    return known >= 0 ? known : this.pieces_.push(piece) - 1;
  }

  private material_(id: number, side: THREE.Side): THREE.ShaderMaterial {
    const key = `${id}|${side}`;
    let m = this.materials_.get(key);
    if (!m) {
      m = numbered(id, side);
      this.materials_.set(key, m);
    }

    return m;
  }

  /** The numbered copies follow the scene: what is shown, where, and what was added or removed since */
  private follow_(): void {
    const gone = new Set(this.twins_.keys());
    const visit = (o: THREE.Object3D, item: string): void => {
      if (!o.visible || o.userData.through || this.skip_.has(o)) {
        return;
      }
      const name = (o.userData.pickAs as string | undefined) ?? (o instanceof THREE.Group && o.name ? o.name : item);
      if (o instanceof THREE.Mesh) {
        const material = o.material as THREE.Material;
        if (material.depthWrite && material.name !== 'Rope') {
          this.twin_(o, name, material.side).visible = true;
          gone.delete(o);
        }
      }
      for (const child of o.children) visit(child, name);
    };
    for (const twin of this.twins_.values()) twin.visible = false;
    visit(this.world_, '');
    for (const o of gone) {
      if (!o.parent) {
        this.twins_.get(o)?.removeFromParent();
        this.twins_.delete(o);
      }
    }
    for (const mesh of this.scene_.children) {
      const item = mesh.userData.item as THREE.Object3D | undefined;
      if (item) mesh.visible = item.visible;
    }
  }

  private twin_(o: THREE.Mesh, item: string, side: THREE.Side): THREE.Mesh {
    let twin = this.twins_.get(o);
    if (!twin) {
      const id = Math.max(
        0,
        this.pieces_.findIndex((p) => p.item === item && !p.connector && !p.cord)
      );
      const material = this.material_(id, side);
      if (o instanceof THREE.InstancedMesh) {
        const many = new THREE.InstancedMesh(o.geometry, material, 0);
        many.instanceMatrix = o.instanceMatrix;
        twin = many;
      } else {
        twin = new THREE.Mesh(o.geometry, material);
      }
      twin.frustumCulled = o.frustumCulled && !(o instanceof THREE.InstancedMesh);
      twin.matrixAutoUpdate = false;
      this.twins_.set(o, twin);
      this.scene_.add(twin);
    }
    if (o instanceof THREE.InstancedMesh) (twin as THREE.InstancedMesh).count = o.count;
    twin.matrix.copy(o.matrixWorld);
    twin.matrixWorldNeedsUpdate = true;

    return twin;
  }

  /** Look at the scene as the camera sees it now, `w` by `h` screen pixels. The tent door counts from the places to stand. */
  look(renderer: THREE.WebGLRenderer, camera: THREE.Camera, w: number, h: number, standing: boolean): void {
    this.scale_ = Math.min(1, Math.sqrt(MOST / (w * h)));
    const [pw, ph] = [Math.round(w * this.scale_), Math.round(h * this.scale_)];
    if (this.size_[0] !== pw || this.size_[1] !== ph) {
      this.size_ = [pw, ph];
      this.target_.setSize(pw, ph);
      this.numbers_ = new Uint8Array(pw * ph);
    }
    this.areas_.clear();
    this.follow_();
    if (this.door_) this.door_.visible = standing;
    const color = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target_);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.scene_, camera);
    const raw = new Uint8Array(pw * ph * 4);
    renderer.readRenderTargetPixels(this.target_, 0, 0, pw, ph, raw);
    renderer.setRenderTarget(null);
    renderer.setClearColor(color, alpha);
    // The graphics card counts rows from the bottom
    for (let y = 0; y < ph; y++) {
      for (let x = 0, from = (ph - 1 - y) * pw * 4, to = y * pw; x < pw; x++, from += 4, to++) this.numbers_[to] = raw[from];
    }
  }

  /** The clickable area of each of these targets that is seen, as they are when they are the only ones to pick from */
  areas(keys: readonly string[]): Map<string, Area> {
    const id = keys.join();
    let found = this.areas_.get(id);
    if (!found) {
      const claims = [...new Set(keys)].map(claimOf);
      const table = Uint8Array.from(this.pieces_, (p) => (p.item ? claimFor(p, claims) : 0));
      const ids = this.numbers_.map((piece) => table[piece]);
      found = { claims, table, areas: areasOf(ids, this.size_[0], this.size_[1], claims, REACH * this.scale_) };
      this.areas_.set(id, found);
    }
    this.asked_ = found;

    return found.areas;
  }

  /** Which of the targets asked for last is seen at a place on the picture (0..1), for checks */
  seen(x: number, y: number): string | null {
    const [w, h] = this.size_;
    const piece = this.numbers_[Math.floor(y * h) * w + Math.floor(x * w)];

    return this.asked_?.claims[this.asked_.table[piece] - 1]?.key.replace(/^cord:/u, '') ?? null;
  }

  dispose(): void {
    this.target_.dispose();
    for (const m of this.materials_.values()) m.dispose();
  }
}
