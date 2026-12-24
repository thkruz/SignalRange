/**
 * @file forest - Flat pictures of scanned firs and pines around a Campaign 6 site
 * @description Each tree is turned toward the site. The forward post stands at the tree line: a close belt of trees behind it,
 * young growth in front of the belt, and the far forest around both sites.
 */

import * as THREE from 'three';
import { type GroundPlan, random } from './terrain';

/** The belt behind the forward post, three.js x and z: how many, from where to where, how tall */
const BELT: Array<{ count: number; x: [number, number]; z: [number, number]; height: [number, number] }> = [
  { count: 80, x: [-20, 20], z: [-22, -11.5], height: [6.5, 11] },
  { count: 22, x: [-13, 14], z: [-12, -9.6], height: [4, 7] },
  { count: 46, x: [-13, 14], z: [-11, -8.4], height: [0.8, 2.6] },
  { count: 16, x: [12, 20], z: [-10, -1], height: [4, 9] },
  { count: 10, x: [-22, -15], z: [-10, 1], height: [4, 8] },
];

interface Tree {
  m: THREE.Matrix4;
  color: THREE.Color;
  r: number;
}

/**
 * @param pictures firs first, then pines, the same number of each
 * @returns the meshes; their materials take the weather's tint
 */
export function forest(pictures: THREE.Texture[], post: boolean, sun: THREE.Vector3, plan: GroundPlan): THREE.InstancedMesh[] {
  const rnd = random(913);
  const card = new THREE.PlaneGeometry(0.625, 1).translate(0, 0.5, 0);
  const sets = pictures.map((): Tree[] => []);
  const kinds = pictures.length / 2;
  const haze = new THREE.Color(0.8, 0.9, 1.0);
  const add = (x: number, z: number, size: number, pine: boolean, turn: number): void => {
    const r = Math.hypot(x, z);
    const lit = 0.5 - 0.5 * Math.cos(Math.atan2(z, x) - Math.atan2(sun.z, sun.x));
    sets[(pine ? kinds : 0) + Math.floor(rnd() * kinds)].push({
      m: new THREE.Matrix4().compose(
        new THREE.Vector3(x, -0.15, z),
        new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, turn),
        // Mirrored half the time, so one picture reads as two trees
        new THREE.Vector3(size * (0.85 + rnd() * 0.4) * (rnd() < 0.5 ? -1 : 1), size, size)
      ),
      color: new THREE.Color(0.95, 0.92, 0.72).multiplyScalar(0.42 + 0.55 * lit + (rnd() - 0.5) * 0.18).lerp(haze, Math.max(0, (r - 19) / 48) * 0.25),
      r,
    });
  };

  for (let i = 0; i < 520; i++) {
    const a = rnd() * Math.PI * 2;
    const r = (post ? 21 : 27) + 34 * rnd() ** 0.8;
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    if (Math.abs(plan.side(x, z)) < 4 && z > 0) continue;
    // Stands of one kind, mixed at their edges
    add(x, z, 6.5 + rnd() * 5.5 + r * 0.05, Math.sin(a * 5) + rnd() - 0.5 > 0.15, Math.atan2(-x, -z));
  }
  for (const { count, x, z, height } of post ? BELT : []) {
    for (let i = 0; i < count; i++) {
      // One per stretch of the belt, so no gap opens in it
      const px = x[0] + ((i + rnd()) / count) * (x[1] - x[0]);
      const pz = z[0] + rnd() * (z[1] - z[0]);
      const size = height[0] + rnd() * (height[1] - height[0]);
      const turn = Math.atan2(-px, -pz) + (rnd() - 0.5) * 0.5;
      const pine = Math.sin(px * 0.45) + rnd() - 0.5 > 0.1;
      add(px, pz, size, pine, turn);
      // A second leaf of the card across the first gives a near tree some body
      if (size > 3) add(px + 0.02, pz - 0.02, size * 0.96, pine, turn + 1.25);
    }
  }

  return sets.map((set, k) => {
    set.sort((a, b) => b.r - a.r);
    const mesh = new THREE.InstancedMesh(card, new THREE.MeshBasicMaterial({ map: pictures[k], alphaTest: 0.4, alphaToCoverage: true, side: THREE.DoubleSide }), set.length);
    set.forEach(({ m, color }, i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, color);
    });

    return mesh;
  });
}
