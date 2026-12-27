/**
 * @file connector-wear - Raised crust and water beads, scattered over a body where it corrodes and where water stays
 */

import { indexEach } from '@app/graphics/index-each';
import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';

/** Same picture for the same connector each time (mulberry32) */
export function seeded(seed: number): () => number {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function samplerOf(surface: THREE.BufferGeometry, weight: string, random: () => number): MeshSurfaceSampler {
  const sampler = new MeshSurfaceSampler(new THREE.Mesh(surface)).setWeightAttribute(weight);
  // Missing from the published types
  (sampler as unknown as { setRandomGenerator(next: () => number): void }).setRandomGenerator(random);

  return sampler.build();
}

const lump = (random: () => number): THREE.BufferGeometry => {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.getAttribute('position');
  const seen = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((n) => n.toFixed(3)).join();
    const k = seen.get(key) ?? 0.68 + random() * 0.6;
    seen.set(key, k);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();

  return g;
};

const GREENS = [0x2c6650, 0x3c7f66, 0x57977c, 0x7fae98, 0x23503f].map((c) => new THREE.Color(c));
const WHITES = [0xc9cec2, 0xb3c0b3, 0xd6d5c9].map((c) => new THREE.Color(c));
const UP = new THREE.Vector3(0, 0, 1);

/** Grains of green and white powder, gathered in patches */
export function crustOn(surface: THREE.BufferGeometry, amount: number, size: number, material: THREE.Material, seed: number): THREE.InstancedMesh {
  const random = seeded(seed);
  const sampler = samplerOf(surface, 'prone', random);
  const count = Math.round(500 + 4200 * amount ** 1.4);
  const mesh = new THREE.InstancedMesh(indexEach(lump(random)), material, count);
  const [at, normal] = [new THREE.Vector3(), new THREE.Vector3()];
  const patches = Array.from({ length: Math.round(14 + 30 * amount) }, () => {
    sampler.sample(at, normal);

    return { at: at.clone(), reach: size * (0.04 + 0.1 * random()), white: random() < 0.34 };
  });
  const o = new THREE.Object3D();
  const color = new THREE.Color();
  let n = 0;
  for (let tries = 0; n < count && tries < count * 40; tries++) {
    sampler.sample(at, normal);
    const patch = patches.find((p) => p.at.distanceTo(at) < p.reach * (0.55 + 0.6 * random()));
    if (!patch) {
      continue;
    }
    const s = size ** 0.7 * (0.0045 + 0.019 * random() ** 3) * (0.75 + 0.5 * amount);
    o.position.copy(at).addScaledVector(normal, s * 0.25);
    o.quaternion.setFromUnitVectors(UP, normal);
    o.rotateZ(random() * 6.28);
    o.scale.set(s * (0.8 + 0.5 * random()), s * (0.8 + 0.5 * random()), s * (0.5 + 0.4 * random()));
    o.updateMatrix();
    mesh.setMatrixAt(n, o.matrix);
    const from = patch.white === random() > 0.12 ? WHITES : GREENS;
    mesh.setColorAt(n, color.copy(from[Math.floor(random() * from.length)]).multiplyScalar(0.75 + 0.4 * random()));
    n++;
  }
  mesh.count = n;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = 'crust';

  return mesh;
}

/** Water beads: many small, a few large, none on top of another */
export function beadsOn(surface: THREE.BufferGeometry, amount: number, size: number, material: THREE.Material, seed: number): THREE.InstancedMesh {
  const random = seeded(seed);
  const sampler = samplerOf(surface, 'damp', random);
  const wanted = Math.round(70 + 300 * amount);
  const bead = new THREE.SphereGeometry(1, 28, 20);
  const mesh = new THREE.InstancedMesh(bead, material, wanted);
  const [at, normal] = [new THREE.Vector3(), new THREE.Vector3()];
  const placed: { at: THREE.Vector3; r: number }[] = [];
  const o = new THREE.Object3D();
  for (let tries = 0; placed.length < wanted && tries < wanted * 12; tries++) {
    sampler.sample(at, normal);
    // Large beads first, small ones fill in between
    const share = 1 - placed.length / wanted;
    const r = size ** 0.55 * (0.017 + 0.14 * share ** 4 * (0.45 + 0.55 * amount) + 0.024 * random());
    if (placed.some((p) => p.at.distanceTo(at) < (p.r + r) * 0.95)) {
      continue;
    }
    o.position.copy(at).addScaledVector(normal, r * 0.28);
    o.quaternion.setFromUnitVectors(UP, normal);
    o.rotateZ(random() * 6.28);
    o.scale.set(r * (0.9 + 0.25 * random()), r * (0.9 + 0.25 * random()), r * (0.62 + 0.14 * random()));
    o.updateMatrix();
    mesh.setMatrixAt(placed.length, o.matrix);
    placed.push({ at: at.clone(), r });
  }
  mesh.count = placed.length;
  mesh.castShadow = false;
  mesh.name = 'water';

  return mesh;
}
