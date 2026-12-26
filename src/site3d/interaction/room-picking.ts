/**
 * @file room-picking - Pointing at the parts of a room, for its three.js scene
 * @description Tells the picker and the outline which object, copy or hit area each part is. A scene on the stage passes
 * its `look`, `areas`, `pointsOf` and `highlight` on to this.
 */

import * as THREE from 'three';
import { Outline } from './outline';
import type { Area, Claim } from './pick-areas';
import { Picker, type PickRules } from './picker';
import type { PickablePart } from './place';
import type { Vec3 } from './projection';

/** A shape of a part that is not an object of its own */
interface Shape {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  item?: THREE.Object3D;
}

export class RoomPicking {
  private readonly parts_ = new Map<string, PickablePart>();
  private readonly items_ = new Map<string, THREE.Object3D | null>();
  private readonly picker_: Picker;
  private readonly outline_: Outline;
  private readonly points_ = new Map<string, readonly Vec3[]>();
  private lit_: readonly string[] = [];

  constructor(
    scene: THREE.Scene,
    private readonly camera_: THREE.Camera,
    parts: readonly PickablePart[],
    skip: readonly THREE.Object3D[] = []
  ) {
    const rules: PickRules<{ item: string }> = {
      claimOf: (key): Claim => {
        const part = this.parts_.get(key);

        return { key, kind: part?.reach ?? 'exact', over: part?.over };
      },
      claimFor: ({ item }, claims) => claims.findIndex((c) => c.key === item) + 1,
    };
    this.setParts_(parts);
    this.picker_ = new Picker(scene, this.items_, rules, skip);
    this.outline_ = new Outline(scene, camera_, { item: (key) => this.items_.get(key) });
    this.layHits_();
  }

  /** Add this to the composer after what draws the scene */
  get pass(): Outline['pass'] {
    return this.outline_.pass;
  }

  /** The room was changed: parts added, removed or moved */
  setParts(parts: readonly PickablePart[]): void {
    this.setParts_(parts);
    this.layHits_();
    this.highlight(this.lit_);
  }

  private setParts_(parts: readonly PickablePart[]): void {
    for (const { object } of this.parts_.values()) {
      if (object instanceof THREE.Object3D) delete object.userData.pickAs;
      else if (object) delete object.mesh.userData.pickEach;
    }
    this.parts_.clear();
    this.items_.clear();
    this.points_.clear();
    for (const part of parts) {
      const { id, object } = part;
      this.parts_.set(id, part);
      this.items_.set(id, object instanceof THREE.Object3D ? object : null);
      if (object instanceof THREE.Object3D) {
        object.userData.pickAs = id;
      } else if (object) {
        object.mesh.userData.pickEach ??= [];
        (object.mesh.userData.pickEach as string[])[object.copy] = id;
      }
    }
  }

  private layHits_(): void {
    this.picker_.setLayer('hit', {
      above: 1,
      larger: true,
      pieces: [...this.parts_.values()].flatMap(({ id, hit }) => (hit ? [{ piece: { item: id }, geometry: hit.geometry, on: hit.on }] : [])),
    });
  }

  /** Null when the part is an object of the scene, or not in this scene */
  private shapeOf_({ object, hit }: PickablePart): Shape | null {
    if (object instanceof THREE.Object3D) {
      return null;
    }
    if (object) {
      const { mesh, copy } = object;
      mesh.updateWorldMatrix(true, false);
      const matrix = new THREE.Matrix4();
      mesh.getMatrixAt(copy, matrix);

      return { geometry: mesh.geometry, matrix: matrix.premultiply(mesh.matrixWorld), item: mesh };
    }
    hit?.on?.updateWorldMatrix(true, false);

    return hit ? { geometry: hit.geometry, matrix: hit.on?.matrixWorld.clone() ?? new THREE.Matrix4(), item: hit.on } : null;
  }

  /** Find out what is in front at every pixel; once the camera is still */
  look(renderer: THREE.WebGLRenderer, width: number, height: number, standing: boolean): Promise<void> {
    return this.picker_.look(renderer, this.camera_, width, height, standing);
  }

  areas(keys: readonly string[]): ReadonlyMap<string, Area> {
    return this.picker_.areas(keys);
  }

  /** The corners of the box around a part, in the world */
  pointsOf(id: string): readonly Vec3[] {
    let points = this.points_.get(id);
    if (!points) {
      const part = this.parts_.get(id);
      const box = new THREE.Box3();
      const shape = part ? this.shapeOf_(part) : null;
      if (shape) {
        shape.geometry.computeBoundingBox();
        box.copy(shape.geometry.boundingBox ?? box).applyMatrix4(shape.matrix);
      } else if (part?.object instanceof THREE.Object3D) {
        box.setFromObject(part.object);
      }
      const { min, max } = box;
      points = box.isEmpty() ? [] : [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z): Vec3 => [x, y, z])));
      this.points_.set(id, points);
    }

    return points;
  }

  /** Light up these parts and nothing else. Call it again, or `again`, when they moved. */
  highlight(ids: readonly string[]): void {
    this.lit_ = ids;
    for (const id of ids) {
      const part = this.parts_.get(id);
      const shape = part ? this.shapeOf_(part) : null;
      if (shape || this.outline_.has(id)) this.outline_.setShapes(id, shape ? [shape] : []);
    }
    this.outline_.light(ids);
  }

  /** The scene changed: where things are has to be asked again */
  again(): void {
    this.points_.clear();
    this.highlight(this.lit_);
  }

  /** Before every drawing */
  follow(): void {
    this.outline_.follow(this.camera_);
  }

  dispose(): void {
    this.picker_.dispose();
    this.outline_.pass.dispose();
  }
}
