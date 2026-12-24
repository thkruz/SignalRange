/**
 * @file outline - Lights up what the player points at
 * @description A line around the visible edge of the thing; the thing itself stays as it is. Shapes of their own can be
 * given for keys that are not an object of the scene: one plug of a merged model, one copy of an instanced mesh.
 */

import * as THREE from 'three';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import type { Vec3 } from './projection';

/** A shape lit up on its own is drawn this much closer to the eye than the model it is part of, meters */
const LIFT = 0.0015;
/** Outline points kept per object: enough for a tight outline from any side */
const DIRECTIONS = 220;

export interface LitShape {
  geometry: THREE.BufferGeometry;
  /** The object it is part of: hidden together with it */
  item?: THREE.Object3D;
  /** From the geometry to the world; without it the geometry is in world axes */
  matrix?: THREE.Matrix4;
}

export interface OutlineOptions {
  /** The object of a key that has no shapes of its own */
  item: (key: string) => THREE.Object3D | null | undefined;
  /** Objects that light up with a key */
  also?: (key: string) => readonly THREE.Object3D[];
  /** Things that lie on others and must not change how those light up (snow, dirt) */
  ignore?: () => readonly THREE.Object3D[];
}

class Pass extends OutlinePass {
  ignore: () => readonly THREE.Object3D[] = () => [];

  override render(...args: Parameters<OutlinePass['render']>): void {
    const shown = this.ignore().filter((o) => o.visible);
    for (const o of shown) o.visible = false;
    super.render(...args);
    for (const o of shown) o.visible = true;
  }
}

export class Outline {
  /** Goes after everything that draws the scene */
  readonly pass: OutlinePass;
  private readonly groups_ = new Map<string, THREE.Group>();
  private readonly unseen_ = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  private lit_: readonly string[] = [];

  constructor(
    private readonly scene_: THREE.Scene,
    camera: THREE.Camera,
    private readonly options_: OutlineOptions
  ) {
    const pass = new Pass(new THREE.Vector2(4, 4), scene_, camera);
    pass.ignore = options_.ignore ?? pass.ignore;
    pass.visibleEdgeColor.set(0xffd866);
    // Nothing shows through walls and ground: a cable behind a wall would look like a line drawn across it
    pass.hiddenEdgeColor.set(0x000000);
    Object.assign(pass, { edgeStrength: 5, edgeGlow: 0.5, edgeThickness: 2, enabled: false });
    // The pass packs its depth for four bytes. In its half floats that is centimeters off, and a small shape counts as hidden.
    pass.renderTargetDepthBuffer.texture.type = THREE.UnsignedByteType;
    this.pass = pass;
  }

  /** A thin warm white line, for a view without any other marks */
  soften(isSoft: boolean): void {
    this.pass.visibleEdgeColor.set(isSoft ? 0xfff1d6 : 0xffd866);
    Object.assign(this.pass, isSoft ? { edgeStrength: 3.2, edgeGlow: 0.25, edgeThickness: 1.2 } : { edgeStrength: 5, edgeGlow: 0.5, edgeThickness: 2 });
  }

  /** Give a key shapes of its own, instead of the ones it had. Returns the group, which only the outline can see. */
  setShapes(key: string, shapes: readonly LitShape[]): THREE.Group {
    let group = this.groups_.get(key);
    if (!group) {
      group = new THREE.Group();
      group.visible = false;
      group.userData.through = true;
      this.groups_.set(key, group);
      this.scene_.add(group);
    }
    group.clear();
    group.position.set(0, 0, 0);
    group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const { geometry, item, matrix } of shapes) {
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, this.unseen_);
      if (matrix) mesh.applyMatrix4(matrix);
      mesh.userData.item = item;
      group.add(mesh);
      box.expandByObject(mesh);
    }
    group.userData.middle = box.getCenter(new THREE.Vector3());

    return group;
  }

  has(key: string): boolean {
    return this.groups_.has(key);
  }

  /** The geometries a key has now */
  shapesOf(key: string): THREE.BufferGeometry[] {
    return (this.groups_.get(key)?.children ?? []).map((c) => (c as THREE.Mesh).geometry);
  }

  /** Light up these keys and nothing else */
  light(keys: readonly string[]): void {
    this.lit_ = keys;
    for (const group of this.groups_.values()) group.visible = false;
    this.pass.selectedObjects = keys.flatMap((key): THREE.Object3D[] => {
      const also = (this.options_.also?.(key) ?? []).filter((o) => o.visible);
      const group = this.groups_.get(key);
      if (group) {
        group.visible = true;

        return [...also, ...group.children.filter((c) => (c.userData.item as THREE.Object3D | undefined)?.visible ?? true)];
      }
      const item = this.options_.item(key);

      return item?.visible ? [...also, item] : also;
    });
    this.pass.enabled = this.pass.selectedObjects.length > 0;
  }

  /** The scene changed: what is lit may be somewhere else, or gone */
  again(): void {
    this.light(this.lit_);
  }

  /** Before drawing: the shapes lie just in front of what they are part of */
  follow(camera: THREE.Camera): void {
    for (const group of this.groups_.values()) {
      if (group.visible) {
        group.position
          .copy(camera.position)
          .sub(group.userData.middle as THREE.Vector3)
          .setLength(LIFT);
      }
    }
  }
}

/** World points around an object, enough to know where it is on screen from any side */
export function outlinePoints(item: THREE.Object3D): Vec3[] {
  const best = new Float64Array(DIRECTIONS).fill(Number.NEGATIVE_INFINITY);
  const found: Vec3[] = new Array(DIRECTIONS);
  const dirs = Array.from({ length: DIRECTIONS }, (_, i): Vec3 => {
    const y = 1 - (2 * i + 1) / DIRECTIONS;
    const a = i * 2.399963;
    const r = Math.sqrt(1 - y * y);

    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });
  const v = new THREE.Vector3();
  item.updateWorldMatrix(true, true);
  item.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) {
      return;
    }
    const p = (o.geometry as THREE.BufferGeometry).getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      for (let k = 0; k < DIRECTIONS; k++) {
        const d = dirs[k][0] * v.x + dirs[k][1] * v.y + dirs[k][2] * v.z;
        if (d > best[k]) {
          best[k] = d;
          found[k] = [v.x, v.y, v.z];
        }
      }
    }
  });

  return [...new Set(found.filter(Boolean).map((p) => p.join()))].map((s) => s.split(',').map(Number) as unknown as Vec3);
}
