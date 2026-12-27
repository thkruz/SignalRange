/** Sample the fixed site from the dish, independently of the player's camera and graphics quality. */
import * as THREE from 'three';

const alpha = new WeakMap<THREE.Texture, ImageData>();

/** The forest uses crossed picture planes. Empty pixels between branches are sky. */
function solid(hit: THREE.Intersection): boolean {
  const material = (hit.object as THREE.Mesh).material;
  if (!(material instanceof THREE.MeshBasicMaterial) || !material.alphaTest || !material.map || !hit.uv) return true;
  const texture = material.map;
  let pixels = alpha.get(texture);
  if (!pixels) {
    const canvas = document.createElement('canvas');
    const image = texture.image as HTMLImageElement;
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(image, 0, 0);
    pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    alpha.set(texture, pixels);
  }
  const uv = texture.transformUv(hit.uv.clone());
  const x = Math.min(pixels.width - 1, Math.floor(uv.x * pixels.width));
  const y = Math.min(pixels.height - 1, Math.floor(uv.y * pixels.height));
  return pixels.data[4 * (y * pixels.width + x) + 3] >= 255 * material.alphaTest;
}

export function siteSky(origin: THREE.Vector3, heading: number, objects: THREE.Object3D[]) {
  const candidates: THREE.Mesh[] = [];
  const bounds = new THREE.Box3();
  for (const object of objects) {
    object.updateWorldMatrix(true, true);
    object.traverseVisible((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      bounds.setFromObject(child);
      if (bounds.max.y > origin.y) candidates.push(child);
    });
  }
  const ray = new THREE.Raycaster(origin, undefined, 0.01);
  const cache = new Map<string, boolean>();
  return (az: number, el: number): boolean => {
    const key = az + ',' + el;
    const known = cache.get(key);
    if (known !== undefined) return known;
    const bearing = THREE.MathUtils.degToRad(az - heading);
    const elevation = THREE.MathUtils.degToRad(el);
    ray.ray.direction.set(Math.sin(bearing) * Math.cos(elevation), Math.sin(elevation), -Math.cos(bearing) * Math.cos(elevation));
    const blocked = ray.intersectObjects(candidates, false).some(solid);
    cache.set(key, blocked);
    return blocked;
  };
}
