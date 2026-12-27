import { BufferAttribute, type BufferGeometry, type Group, type Mesh, type MeshPhysicalMaterial, type Object3D } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const isMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true;

/** Files are packed with integer positions (web/pack.mjs in the art folder); put them back in meters */
function unpackPositions(model: Object3D): void {
  const done = new Set<BufferGeometry>();
  model.traverse((o) => {
    if (!isMesh(o) || done.has(o.geometry)) return;
    done.add(o.geometry);
    // A mesh with several materials arrives as a group, which carries the numbers
    const packing = o.userData.posScale ? o.userData : o.parent?.userData;
    if (!packing?.posScale) throw new Error(`${o.name} was not packed by web/pack.mjs`);
    const { posScale, posOffset } = packing as { posScale: number; posOffset: [number, number, number] };
    const packed = o.geometry.getAttribute('position');
    const meters = new Float32Array(packed.count * 3);
    for (let i = 0; i < packed.count; i++) {
      meters[i * 3] = packed.getX(i) * posScale + posOffset[0];
      meters[i * 3 + 1] = packed.getY(i) * posScale + posOffset[1];
      meters[i * 3 + 2] = packed.getZ(i) * posScale + posOffset[2];
    }
    o.geometry.setAttribute('position', new BufferAttribute(meters, 3));
    o.geometry.computeBoundingBox();
    o.geometry.computeBoundingSphere();
  });
}

/** A pane is simply seen through. Glass that bends light makes the renderer draw everything behind it a second time, every frame. */
export function thinGlass(model: Object3D): void {
  model.traverse((o) => {
    if (!isMesh(o)) return;
    for (const material of [o.material].flat() as MeshPhysicalMaterial[]) {
      if (!material.transmission) continue;
      material.transmission = 0;
      material.transparent = true;
      material.opacity = Math.min(material.opacity, 0.15);
      material.depthWrite = false;
    }
  });
}

export async function loadModel(url: string): Promise<Group> {
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  unpackPositions(scene);
  thinGlass(scene);

  return scene;
}
