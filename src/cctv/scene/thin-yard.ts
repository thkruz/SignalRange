import { thinned } from '@app/graphics/thin-out';
import { type BufferGeometry, InstancedMesh, type MeshStandardMaterial, type Object3D } from 'three';

/** Scanned models that stand in a yard many times. Cameras and the window of the station see them from meters away. */
const COPIES = 5;
/** A fence post has 4,500 triangles, and a yard has over a hundred of them */
const HEAVY = 1500;
const PLANT_SHARE = 0.35;
/** Thousands of tufts are a meadow around the yard, far from every camera */
const MEADOW = { copies: 1000, share: 0.1 };
/** In meters. A post is a few centimeters thick, and the nearest camera is some meters away. */
const MOST_MOVED = 0.004;

/** Takes most triangles out of what the yard is full of. Call it after `makeAlike` and wait for `ThinOut.ready` before. */
export function thinYard(root: Object3D): void {
  const done = new Map<string, BufferGeometry>();
  root.traverse((o) => {
    if (!(o instanceof InstancedMesh) || o.count < COPIES) return;
    const whole = o.geometry as BufferGeometry;
    const isPlant = (o.material as MeshStandardMaterial).alphaTest > 0;
    if (!isPlant && (whole.index?.count ?? 0) / 3 < HEAVY) return;
    const key = `${whole.uuid} ${isPlant && o.count >= MEADOW.copies}`;
    const thin = done.get(key) ?? (isPlant ? thinned(whole, o.count < MEADOW.copies ? PLANT_SHARE : MEADOW.share) : thinned(whole, 0, MOST_MOVED));
    done.set(key, thin);
    o.geometry = thin;
  });
}
