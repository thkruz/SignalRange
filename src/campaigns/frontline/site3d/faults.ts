/**
 * @file faults - Shows the plant's faults on the 3D equipment
 * @description Crust and water on connectors, cut or crushed cable, snow and a snagged net on the dishes, dark lights.
 */

import { indexEach } from '@app/graphics/index-each';
import type { Vec3 } from '@app/site3d/interaction/projection';
import * as THREE from 'three';
import type { Hour } from './hour';
import { harmSpot } from './overlay';
import { NEEDS, type SiteMode3d } from './site3d-map';
import type { CableHarm, SiteState } from './site3d-state';
import { plainSurface } from './surfaces';
import type { World } from './world';
import { worldVec } from './world';

/** Drawn cable radius at the damage (meters) */
const R = 0.0052;
const CELL = 0.018;
const v3 = (p: Vec3): THREE.Vector3 => new THREE.Vector3(...p);

function random(seed: number): () => number {
  let s = seed;

  return () => {
    s = (s * 16807) % 2147483647;

    return (s - 1) / 2147483646;
  };
}

/** Highest surface of an object above each cell of a flat grid (NaN where there is none) */
function heights(item: THREE.Object3D, pad: number): { x0: number; z0: number; nx: number; nz: number; y: Float32Array; up: Float32Array } {
  const box = new THREE.Box3().setFromObject(item);
  const [x0, z0] = [box.min.x - pad, box.min.z - pad];
  const nx = Math.ceil((box.max.x + pad - x0) / CELL) + 1;
  const nz = Math.ceil((box.max.z + pad - z0) / CELL) + 1;
  const y = new Float32Array(nx * nz).fill(Number.NaN);
  const up = new Float32Array(nx * nz);
  item.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) {
      return;
    }
    const p = (o.geometry as THREE.BufferGeometry).getAttribute('position');
    const index = (o.geometry as THREE.BufferGeometry).getIndex();
    const count = index ? index.count : p.count;
    for (let t = 0; t < count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (index ? index.getX(t + k) : t + k));
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p.getX(a), p.getY(a), p.getZ(a), p.getX(b), p.getY(b), p.getZ(b), p.getX(c), p.getY(c), p.getZ(c)];
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      if (Math.abs(area) < 1e-10) {
        continue;
      }
      const n = Math.abs(area) / Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), area, (bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
      const lo = (q: number, o0: number): number => Math.max(0, Math.ceil((q - o0) / CELL));
      const hi = (q: number, o0: number, m: number): number => Math.min(m - 1, Math.floor((q - o0) / CELL));
      for (let j = lo(Math.min(az, bz, cz), z0); j <= hi(Math.max(az, bz, cz), z0, nz); j++) {
        for (let i = lo(Math.min(ax, bx, cx), x0); i <= hi(Math.max(ax, bx, cx), x0, nx); i++) {
          const [px, pz] = [x0 + i * CELL, z0 + j * CELL];
          const v = ((px - ax) * (cz - az) - (cx - ax) * (pz - az)) / area;
          const w = ((bx - ax) * (pz - az) - (px - ax) * (bz - az)) / area;
          if (v < 0 || w < 0 || v + w > 1) {
            continue;
          }
          const h = ay + v * (by - ay) + w * (cy - ay);
          const k = j * nx + i;
          if (!(y[k] >= h)) {
            y[k] = h;
            up[k] = n;
          }
        }
      }
    }
  });

  return { x0, z0, nx, nz, y, up };
}

/** A sheet over the grid cells that have a height, broken where it would jump */
function sheet(g: { x0: number; z0: number; nx: number; nz: number }, y: Float32Array, jump: number, uvSize: number): THREE.BufferGeometry {
  const at = new Int32Array(y.length).fill(-1);
  const pos: number[] = [];
  const uv: number[] = [];
  y.forEach((h, k) => {
    if (Number.isNaN(h)) {
      return;
    }
    const [x, z] = [g.x0 + (k % g.nx) * CELL, g.z0 + Math.floor(k / g.nx) * CELL];
    at[k] = pos.length / 3;
    pos.push(x, h, z);
    uv.push(x / uvSize, z / uvSize);
  });
  const index: number[] = [];
  for (let j = 0; j < g.nz - 1; j++) {
    for (let i = 0; i < g.nx - 1; i++) {
      const q = [j * g.nx + i, (j + 1) * g.nx + i, (j + 1) * g.nx + i + 1, j * g.nx + i + 1];
      const hs = q.map((k) => y[k]);
      if (q.every((k) => at[k] >= 0) && Math.max(...hs) - Math.min(...hs) < jump) {
        index.push(at[q[0]], at[q[1]], at[q[2]], at[q[0]], at[q[2]], at[q[3]]);
      }
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(index);
  out.computeVertexNormals();

  return out;
}

function snowOn(item: THREE.Object3D): THREE.Mesh {
  const g = heights(item, CELL * 2);
  const rnd = random(11);
  const covered = (k: number): boolean => !Number.isNaN(g.y[k]) && g.up[k] > 0.3;
  const y = g.y.map((h, k) => {
    if (!covered(k)) {
      return Number.NaN;
    }
    // Thinner toward the rim, so the pack has a rounded edge
    let edge = 4;
    for (let d = 1; d < 4 && edge === 4; d++) {
      if ([k - d, k + d, k - d * g.nx, k + d * g.nx].some((q) => q < 0 || q >= g.y.length || !covered(q))) {
        edge = d;
      }
    }
    const [i, j] = [k % g.nx, Math.floor(k / g.nx)];
    const lump = 0.5 + 0.25 * Math.sin(i * 0.31 + Math.sin(j * 0.23) * 2) + 0.25 * Math.sin(j * 0.27 + Math.sin(i * 0.19) * 2);

    return h - 0.004 + 0.052 * Math.sqrt((edge - 1) / 3) * (0.55 + 0.45 * lump) + rnd() * 0.0025;
  });
  const mesh = new THREE.Mesh(sheet(g, y, 0.11, 1), new THREE.MeshStandardMaterial({ color: new THREE.Color(0.8, 0.84, 0.9), roughness: 0.88, side: THREE.DoubleSide }));
  mesh.castShadow = mesh.receiveShadow = true;

  return mesh;
}

/** A torn piece of camouflage net lying over the object and hanging down around it */
function netOn(item: THREE.Object3D, material: THREE.Material | null): THREE.Mesh {
  const g = heights(item, 0.2);
  const y = g.y.map((h) => (Number.isNaN(h) ? -1 : h + 0.012));
  // Cloth: no cell is more than a steep slope below its neighbor. Two sweeps spread the heights outward.
  const drop = CELL * 1.35;
  const pull = (k: number, q: number, d: number): void => {
    if (y[q] - d > y[k]) y[k] = y[q] - d;
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 1; j < g.nz - 1; j++) {
      for (let i = 1; i < g.nx - 1; i++) {
        const k = j * g.nx + i;
        for (const q of [k - 1, k - g.nx, k - g.nx - 1, k - g.nx + 1]) pull(k, q, drop);
      }
    }
    for (let j = g.nz - 2; j > 0; j--) {
      for (let i = g.nx - 2; i > 0; i--) {
        const k = j * g.nx + i;
        for (const q of [k + 1, k + g.nx, k + g.nx + 1, k + g.nx - 1]) pull(k, q, drop);
      }
    }
  }
  const [cx, cz] = [(g.nx - 1) / 2, (g.nz - 1) / 2];
  const cut = y.map((h, k) => {
    const [i, j] = [k % g.nx, Math.floor(k / g.nx)];
    const a = Math.atan2(j - cz, i - cx);
    const r = Math.hypot((i - cx) / cx, (j - cz) / cz);
    if (r > 1.02 + 0.1 * Math.sin(a * 3 + 1) + 0.06 * Math.sin(a * 7)) {
      return Number.NaN;
    }

    return Math.max(0.012, h + 0.006 * Math.sin(i * 0.5) * Math.sin(j * 0.43));
  });
  const mesh = new THREE.Mesh(sheet(g, cut, 0.3, 0.9), material ?? new THREE.MeshStandardMaterial({ color: 0x4a5230, side: THREE.DoubleSide }));
  mesh.castShadow = mesh.receiveShadow = true;

  return mesh;
}

/** Small lumps scattered over a ball around a connector */
function specks(at: Vec3, count: number, spread: number, size: number, material: THREE.Material, seed: number): THREE.InstancedMesh {
  const rnd = random(seed);
  const mesh = new THREE.InstancedMesh(indexEach(new THREE.IcosahedronGeometry(1, 1)), material, count);
  const m = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    const d = new THREE.Vector3(rnd() - 0.5, rnd() - 0.35, rnd() - 0.5).normalize().multiplyScalar(spread * (0.75 + 0.35 * rnd()));
    const s = size * (0.35 + rnd());
    m.compose(d.add(v3(at)), new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6)), new THREE.Vector3(s, s * (0.5 + 0.4 * rnd()), s));
    mesh.setMatrixAt(i, m);
  }
  mesh.castShadow = mesh.receiveShadow = true;

  return mesh;
}

const paint = (color: number, roughness: number, metalness = 0): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const water = (): THREE.Material =>
  new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.03, transmission: 0, transparent: true, opacity: 0.42, clearcoat: 1, envMapIntensity: 1.6 });

function harmOn(mode: SiteMode3d, harm: CableHarm): THREE.Object3D[] {
  const { at, dir } = harmSpot(mode, harm);
  const group = new THREE.Group();
  group.position.copy(v3(at));
  group.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), v3(dir));
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);

    return mesh;
  };
  const rod = (r: number, l: number): THREE.BufferGeometry => new THREE.CylinderGeometry(r, r, l, 14).rotateZ(Math.PI / 2);
  if (harm.kind === 'water') {
    const wet = specks([0, 0, 0], 70, 0.0075, 0.0021, water(), 5);
    const m = new THREE.Matrix4();
    const rnd = random(9);
    for (let i = 0; i < wet.count; i++) {
      wet.getMatrixAt(i, m);
      m.elements[12] = (rnd() - 0.5) * 0.3;
      wet.setMatrixAt(i, m);
    }
    group.add(wet);
    add(rod(R * 1.08, 0.3), paint(0x0c0d0e, 0.08));
  } else if (harm.kind === 'nick') {
    // The jacket is cut open: white insulation, braid and a glint of copper in the gap
    add(rod(R * 0.9, 0.024), paint(0xd9d5c8, 0.6));
    add(rod(R * 0.98, 0.008), paint(0xb8bbbd, 0.32, 1), 0.004);
    add(rod(R * 1.0, 0.0028), paint(0xc9742f, 0.3, 1), -0.004);
    for (const s of [-1, 1]) {
      const lip = add(new THREE.CylinderGeometry(R * 1.5, R * 1.12, 0.007, 14, 1, true, 0.5, 4.6).rotateZ((s * Math.PI) / 2), paint(0x17181a, 0.7), s * 0.0145);
      (lip.material as THREE.Material).side = THREE.DoubleSide;
    }
  } else {
    // Squashed flat: a wide, thin stretch with bright stress lines
    const long = harm.kind === 'crush' ? 0.085 : 0.034;
    const flat = add(new THREE.SphereGeometry(1, 28, 16), paint(0x202225, 0.5));
    flat.scale.set(long / 2, R * 0.62, R * (harm.kind === 'crush' ? 2.7 : 2.2));
    const lines = harm.kind === 'crush' ? 7 : 3;
    for (let i = 0; i < lines; i++) {
      const x = (i - (lines - 1) / 2) * (long / (lines + 1.5));
      const crease = add(new THREE.BoxGeometry(0.0011, 0.0008, R * 3), paint(0x8b8d8c, 0.8), x, R * 0.6);
      crease.rotation.y = 0.35 * (i % 2 ? 1 : -1);
    }
  }

  return [group];
}

function free(o: THREE.Object3D, keep: THREE.Material | null): void {
  o.removeFromParent();
  o.traverse((c) => {
    if (c instanceof THREE.Mesh) {
      c.geometry.dispose();
      if (c.material !== keep) (c.material as THREE.Material).dispose();
    }
  });
}

/** The display of the power station, drawn with the plant's own numbers */
class PowerDisplay {
  private readonly canvas_ = Object.assign(document.createElement('canvas'), { width: 512, height: 320 });
  private readonly texture_: THREE.Texture;

  constructor(material: THREE.MeshStandardMaterial) {
    const printed = (material.emissiveMap ?? material.map) as THREE.Texture;
    this.texture_ = printed.clone();
    this.texture_.source = new THREE.TextureSource(this.canvas_);
    if (material.emissiveMap) material.emissiveMap = this.texture_;
    if (material.map) material.map = this.texture_;
  }

  show({ pct, inW, outW }: NonNullable<SiteState['power']>): void {
    const g = this.canvas_.getContext('2d');
    if (!g) {
      return;
    }
    const text = (value: string, x: number, y: number, size: number, color: string): void => {
      g.font = `600 ${size}px Bahnschrift, 'Roboto Condensed', 'Arial Narrow', sans-serif`;
      g.fillStyle = color;
      g.fillText(value, x, y);
    };
    g.fillStyle = '#08101c';
    g.fillRect(0, 0, 512, 320);
    g.textBaseline = 'middle';
    text(String(pct), 40, 92, pct > 99 ? 100 : 124, '#96cdff');
    text('%', 212, 116, 56, '#96cdff');
    g.strokeStyle = '#96cdff';
    g.lineWidth = 5;
    g.strokeRect(300, 50, 160, 76);
    g.fillStyle = '#96cdff';
    g.fillRect(462, 74, 10, 28);
    g.fillStyle = pct > 20 ? '#5adc8c' : '#ff8a3c';
    g.fillRect(309, 59, 142 * (pct / 100), 58);
    text('IN', 40, 206, 34, '#6e96be');
    text(`${inW} W`, 40, 262, 58, '#c8e2ff');
    text('OUT', 280, 206, 34, '#6e96be');
    text(`${outW} W`, 280, 262, 58, '#c8e2ff');
    this.texture_.needsUpdate = true;
  }
}

/** Keeps the scene in step with the plant */
export class FaultView {
  private shown_ = '';
  private read_ = '';
  private display_: PowerDisplay | null = null;
  private weather_ = '';
  private hour_: Hour | null = null;
  private readonly made_: THREE.Object3D[] = [];
  private readonly lamps_ = new Map<string, Array<{ m: THREE.MeshStandardMaterial; full: number }>>();

  constructor(
    private readonly world_: World,
    private readonly mode_: SiteMode3d,
    /** Where a spot on a plug is now, when the plug is out */
    private readonly moved_: (id: string, at: Vec3) => Vec3 = (_, at) => at
  ) {
    // Each device gets its own copy of the glowing materials, so one can go dark alone
    for (const id of ['skylink-router', 'vsat-modem', 'power-station', 'laptop']) {
      const list: Array<{ m: THREE.MeshStandardMaterial; full: number }> = [];
      for (const c of world_.items.get(id)?.children ?? []) {
        const mesh = c as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
        if (/^Led|Screen$/u.test(mesh.material.name)) {
          mesh.material = mesh.material.clone();
          plainSurface(mesh.material, mesh.material.userData.isWithin === true, world_.sky);
          if (mesh.material.name === 'PowerScreen') this.display_ = new PowerDisplay(mesh.material);
          list.push({ m: mesh.material, full: mesh.material.emissiveIntensity });
        }
      }
      this.lamps_.set(id, list);
    }
  }

  /** Things on the site that are not part of the models: snow, nets, dirt and damage */
  get added(): readonly THREE.Object3D[] {
    return this.made_;
  }

  /** Returns what changed: nothing, only a display, the picture, or the light as well */
  apply({ power, ...state }: SiteState): 'none' | 'display' | 'picture' | 'light' {
    const read = JSON.stringify(power);
    const reads = power !== undefined && read !== this.read_;
    if (reads) {
      this.read_ = read;
      this.display_?.show(power);
    }
    const key = JSON.stringify(state);
    if (key === this.shown_) {
      return reads ? 'display' : 'none';
    }
    this.shown_ = key;
    const missing = new Set(state.missing);
    for (const [name, item] of this.world_.items) {
      item.visible = !missing.has(NEEDS[name] ?? '');
    }
    const dark = new Set(state.dark);
    for (const [id, lamps] of this.lamps_) {
      for (const { m, full } of lamps) m.emissiveIntensity = dark.has(id) ? 0 : full;
    }
    for (const o of this.made_.splice(0)) free(o, this.world_.net);
    const { points } = this.world_.layout.marks;
    const spot = (id: string): Vec3 | null => (missing.has(id.split(':')[0]) || !points[id] ? null : this.moved_(id, worldVec(points[id])));
    const add = (...list: THREE.Object3D[]): void => {
      // They never get in the way of pointing at the thing they are on
      for (const o of list) o.userData.through = true;
      this.made_.push(...list);
      this.world_.scene.add(...list);
    };
    state.crust.forEach((id, i) => {
      const at = spot(id);
      if (at) {
        add(specks(at, 150, 0.0095, 0.0017, paint(0x7fae93, 0.95), 21 + i), specks(at, 90, 0.0092, 0.0015, paint(0xd8d9c8, 0.95), 41 + i));
      }
    });
    state.drops.forEach((id, i) => {
      const at = spot(id);
      if (at) add(specks(at, 46, 0.0105, 0.0026, water(), 61 + i));
    });
    for (const h of state.harm) {
      if (!missing.has(h.cable)) add(...harmOn(this.mode_, h));
    }
    for (const id of state.snow) {
      const item = this.world_.items.get(id);
      if (item?.visible) {
        const snow = snowOn(item);
        add(snow);
        // Snow on a dish is the dish for the player
        Object.assign(snow.userData, { through: false, pickAs: id });
      }
    }
    for (const id of state.net) {
      const item = this.world_.items.get(id);
      if (item?.visible) add(netOn(item, this.world_.net));
    }
    const hour = state.hour ?? 'day';
    if (this.weather_ !== state.weather || this.hour_ !== hour) {
      this.weather_ = state.weather;
      this.hour_ = hour;
      this.world_.setHour(hour);
      this.world_.setWeather(state.weather);

      return 'light';
    }

    return 'picture';
  }
}
