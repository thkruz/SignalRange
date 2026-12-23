/**
 * Works out where each plug of the 3D site comes to rest once it is out, and writes src/campaigns/frontline/site3d/hanging.json.
 * Run again after camp.glb or post.glb changed: pnpm exec tsx scripts/site3d-hanging.mts [camp|post] [connector]
 *
 * The end of the cable is a chain of points that bends stiffly, the plug a solid body on its end. A hand pulls the plug out of
 * the socket and moves it aside, then lets go; both come to rest on whatever is below them.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { cableEnd, type Hang, hangMatrix, piecesAt, socketFrame } from '../src/campaigns/frontline/site3d/hanging-plugs';
import { TIPS } from '../src/campaigns/frontline/site3d/hanging-shapes';
import { piecesOf, type Triangle, trianglesOf } from '../src/campaigns/frontline/site3d/connectors';

Object.assign(globalThis, { self: globalThis });
const V = THREE.Vector3;
type V3 = THREE.Vector3;
const v3 = (p: readonly number[]): V3 => new V(p[0], p[1], p[2]);
const OUT = 'src/campaigns/frontline/site3d/hanging.json';

/** `pull`: how far the hand pulls it out, `aside`: and where to from there (world), `length`: how much cable moves, all meters */
interface Hint {
  cable: string;
  plug?: string;
  /** Middle of each piece of the plug, its body first, millimeters from the mark of the connector */
  pieces: number[][];
  /** Angled plugs: middle of the socket, likewise */
  socket?: number[];
  /** Straight plugs: from the end of the cable back to the face of the socket */
  back?: number;
  /** How much of the cable is inside the plug and cannot bend */
  stiff?: number;
  pull?: number;
  aside?: number[];
  length?: number;
  /** How far the front of the plug is inside the face of the socket, when it is not level with it */
  tip?: number;
}
const HINTS: Record<string, Record<string, Hint>> = JSON.parse(readFileSync(new URL('./site3d-hanging.json', import.meta.url), 'utf8'));

async function modelsOf(site: string): Promise<Map<string, THREE.Mesh[]>> {
  const file = readFileSync(`public/assets/campaigns/frontline/site3d/${site}.glb`);
  // Without the pictures, which node cannot decode
  const long = file.readUInt32LE(12);
  const json = JSON.parse(file.subarray(20, 20 + long).toString());
  json.materials = json.materials.map((m: { name: string }) => ({ name: m.name }));
  for (const key of ['textures', 'images', 'samplers']) delete json[key];
  json.extensionsRequired = (json.extensionsRequired ?? []).filter((x: string) => !/texture/iu.test(x));
  const text = JSON.stringify(json);
  const padded = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const rest = file.subarray(20 + long);
  const head = Buffer.from(file.subarray(0, 20));
  head.writeUInt32LE(20 + padded.length + rest.length, 8);
  head.writeUInt32LE(padded.length, 12);
  const whole = Uint8Array.from(Buffer.concat([head, padded, rest]));
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(whole.buffer, '');
  scene.updateMatrixWorld(true);
  const models = new Map<string, THREE.Mesh[]>();
  for (const o of scene.children) {
    const list: THREE.Mesh[] = [];
    o.traverse((c) => {
      if (!(c instanceof THREE.Mesh)) return;
      const from = c.geometry.getAttribute('position');
      const flat = Float32Array.from({ length: from.count * 3 }, (_, i) => from.getComponent(Math.floor(i / 3), i % 3));
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(flat, 3)).setIndex(c.geometry.index);
      list.push(new THREE.Mesh(g.applyMatrix4(c.matrixWorld), c.material));
    });
    models.set(o.name, list);
  }

  return models;
}

/** Middles of the flat ends of tubes: a small flat ring of points around a fan of triangles */
function capsOf(lines: Triangle[]): V3[] {
  const points = [...new Map(lines.flat().map((p) => [p.toArray().map((x) => Math.round(x * 2e4)).join(), p])).values()];
  const caps: V3[] = [];
  for (const t of lines) {
    const n = t[1].clone().sub(t[0]).cross(t[2].clone().sub(t[0])).normalize();
    const flat = points.filter((p) => p.distanceTo(t[0]) < 0.02 && Math.abs(p.clone().sub(t[0]).dot(n)) < 2e-4);
    if (flat.length < 8) continue;
    const middle = mean(flat);
    const far = flat.map((p) => p.distanceTo(middle));
    if (Math.max(...far) - Math.min(...far) < 8e-4 && !caps.some((c) => c.distanceTo(middle) < 0.001)) caps.push(middle);
  }

  return caps;
}

const nameOf = (m: THREE.Mesh): string => (m.material as THREE.Material).name;
const mean = (p: readonly V3[]): V3 => p.reduce((s, q) => s.add(q), new V()).divideScalar(p.length);

/** `top`: height of the board it belongs to */
type Side = THREE.Triangle & { what: string; top?: number };

/** Obstacles, by cells of 1 cm */
class Walls {
  private readonly cells_ = new Map<string, Side[]>();
  private readonly hit_ = new V();

  add(t: readonly V3[], what: string, top?: number): void {
    const b = new THREE.Box3().setFromPoints([...t]).expandByScalar(0.01);
    for (let x = Math.floor(b.min.x * 100); x <= b.max.x * 100; x++) {
      for (let y = Math.floor(b.min.y * 100); y <= b.max.y * 100; y++) {
        for (let z = Math.floor(b.min.z * 100); z <= b.max.z * 100; z++) {
          const key = `${x},${y},${z}`;
          const list = this.cells_.get(key) ?? [];
          list.push(Object.assign(new THREE.Triangle(t[0], t[1], t[2]), { what, top }));
          this.cells_.set(key, list);
        }
      }
    }
  }

  /** Where the way from `a` to `b` goes through something first, and the side it came from */
  between(a: V3, b: V3): { at: V3; normal: V3 } | null {
    const long = a.distanceTo(b);
    if (long < 1e-7) return null;
    const ray = new THREE.Ray(a, b.clone().sub(a).divideScalar(long));
    let first: { d: number; at: V3; normal: V3 } | null = null;
    for (const p of [a, b]) {
      for (const t of this.cells_.get(`${Math.floor(p.x * 100)},${Math.floor(p.y * 100)},${Math.floor(p.z * 100)}`) ?? []) {
        if (!ray.intersectTriangle(t.a, t.b, t.c, false, this.hit_)) continue;
        const d = this.hit_.distanceTo(a);
        if (d > long || (first && first.d <= d)) continue;
        const normal = t.getNormal(new V());
        first = { d, at: this.hit_.clone(), normal: normal.dot(ray.direction) > 0 ? normal.negate() : normal };
      }
    }

    return first;
  }

  /** Nearest obstacle point, or null when nothing is near */
  near(p: V3): { d: number; at: V3; t: Side } | null {
    let best: { d: number; at: V3; t: Side } | null = null;
    for (const t of this.cells_.get(`${Math.floor(p.x * 100)},${Math.floor(p.y * 100)},${Math.floor(p.z * 100)}`) ?? []) {
      t.closestPointToPoint(p, this.hit_);
      const d = this.hit_.distanceTo(p);
      if (!best || d < best.d) best = { d, at: this.hit_.clone(), t };
    }

    return best;
  }
}

const NODE = 0.006;
/** How much a rubber cable resists a bend, per round of the solver */
const STIFF = 0.03;

/** Pull, let go, wait. Returns the cable from the last fixed ring to the plug, and the turn of the plug. */
function settle(path: V3[], radius: number, body: V3[], out: V3, hint: Hint, walls: Walls): { path: V3[]; turn: THREE.Quaternion; clear: number } {
  const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
  const n = Math.round(curve.getLength() / NODE);
  const rest = curve.getLength() / n;
  const nodes = Array.from({ length: n + 1 }, (_, i) => curve.getPointAt(i / n));
  const end = path[path.length - 1];
  // The plug and the last two points of the cable are one solid body
  const stiff = 1 + Math.max(1, Math.ceil((hint.stiff ?? 0) / rest));
  const solid = [...body, ...nodes.slice(-stiff).map((p) => p.clone())];
  const home = solid.map((p) => p.clone().sub(end));
  const heart = mean(home);
  const arms = home.map((p) => p.clone().sub(heart));
  const all = [...nodes, ...body.map((p) => p.clone())];
  const before = all.map((p) => p.clone());
  const solidAt = (i: number): V3 => (i < body.length ? all[n + 1 + i] : all[n + 1 - stiff + i - body.length]);
  // Where the model already has the cable pressed into something it may stay so
  const radii = nodes.map((p, i) => (i < 25 ? Math.min(radius, Math.max(0.001, (walls.near(p)?.d ?? 1) - 0.0006)) : radius));
  const turn = new THREE.Quaternion();
  // The tightest bend: about six times the thickness of the cable
  const tight = Math.max(0.018, radius * 6);
  const chord = 2 * tight * Math.sin(rest / tight);
  const [pull, aside] = [hint.pull ?? 0.07, v3(hint.aside ?? [0, 0, 0])];
  const [hold, total] = [700, 5000];
  const [move, d] = [new V(), new V()];
  for (let step = 0; step < total; step++) {
    all.forEach((p, i) => {
      if (i < 2) return;
      move.copy(p).sub(before[i]).multiplyScalar(step > total * 0.7 ? 0.8 : 0.95);
      move.y -= 2e-5;
      before[i].copy(p);
      p.add(move.clampLength(0, 0.0012));
    });
    const held = step < hold;
    for (let round = 0; round < 14; round++) {
      for (let i = 0; i < n; i++) {
        d.copy(all[i + 1]).sub(all[i]);
        const off = (d.length() - rest) / d.length();
        const [a, b] = [i < 2 ? 0 : 1, i + 1 < 2 ? 0 : 1];
        if (a + b === 0) continue;
        all[i].addScaledVector(d, (off * a) / (a + b));
        all[i + 1].addScaledVector(d, (-off * b) / (a + b));
      }
      // Rubber wants to be straight
      for (let i = 1; i < n; i++) {
        d.copy(all[i - 1]).add(all[i + 1]).multiplyScalar(0.5).sub(all[i]).multiplyScalar(STIFF);
        if (i >= 2) all[i].add(d);
        if (i - 1 >= 2) all[i - 1].addScaledVector(d, -0.5);
        if (i + 1 >= 2) all[i + 1].addScaledVector(d, -0.5);
        // and does not kink
        d.copy(all[i + 1]).sub(all[i - 1]);
        const short = chord - d.length();
        if (short > 0) {
          d.setLength(short / 2);
          if (i - 1 >= 2) all[i - 1].sub(d);
          if (i + 1 >= 2) all[i + 1].add(d);
        }
      }
      // The solid body keeps its form: the turn and place that fit its points best
      const now = Array.from(solid, (_, i) => solidAt(i));
      const middle = mean(now);
      for (let k = 0; k < 2; k++) {
        const [axes, spin] = [[0, 1, 2].map((c) => new V().setComponent(c, 1).applyQuaternion(turn)), new V()];
        const cov = [new V(), new V(), new V()];
        now.forEach((p, i) => {
          for (let c = 0; c < 3; c++) cov[c].addScaledVector(p.clone().sub(middle), arms[i].getComponent(c));
        });
        let size = 1e-12;
        axes.forEach((a, c) => {
          spin.add(a.clone().cross(cov[c]));
          size += a.dot(cov[c]);
        });
        spin.divideScalar(Math.abs(size));
        const angle = spin.length();
        if (angle > 1e-9) turn.premultiply(new THREE.Quaternion().setFromAxisAngle(spin.divideScalar(angle), angle)).normalize();
      }
      if (held) {
        const t = Math.min(1, step / 350);
        const s = Math.max(0, Math.min(1, (step - 350) / 300));
        middle.copy(end).add(heart.clone().applyQuaternion(turn)).addScaledVector(out, pull * t).addScaledVector(aside, s);
      }
      now.forEach((p, i) => p.copy(arms[i]).applyQuaternion(turn).add(middle));
      if (round % 3 !== 1) continue;
      all.forEach((p, i) => {
        // The plug starts inside its socket
        if (i < 2 || (step < 200 && i > n - stiff)) return;
        const r = i <= n ? radii[i] + 0.0006 : 0.0012;
        const crossed = walls.between(before[i], p);
        if (crossed) p.copy(crossed.at).addScaledVector(crossed.normal, r);
        const wall = walls.near(p);
        const low = r - p.y;
        if (low > 0) p.y += low;
        // The gap between two boards must not catch it
        const top = wall && wall.d < r ? wall.t.top : undefined;
        if (top !== undefined && p.y < top + r * 0.6 && p.y > top - 0.004 && before[i].y > top - 0.004) p.y = top + r * 0.6;
        const touch = crossed || low > 0 || (wall && wall.d < r);
        if (wall && wall.d < r && wall.d > 1e-7) p.addScaledVector(d.copy(p).sub(wall.at).divideScalar(wall.d), r - wall.d);
        if (touch) before[i].lerp(p, 0.8);
      });
    }
  }
  let clear = 1;
  let at = '';
  all.forEach((p, i) => {
    if (i < 4) return;
    const wall = walls.near(p);
    const room = (wall?.d ?? 1) - (i <= n ? radius : 0);
    if (room < clear) at = `${i <= n ? `cable ${i} of ${n}` : 'plug'} at ${wall?.t.what}`;
    clear = Math.min(clear, room);
  });

  const still = Math.max(...all.map((p, i) => p.distanceTo(before[i])));
  if (still > 2e-5) console.log('still moving, mm per step', (still * 1000).toFixed(3));
  console.log('closest:', at);

  return { path: nodes, turn, clear };
}

const round = (p: V3 | number[]): number[] => (Array.isArray(p) ? p : p.toArray()).map((x) => Math.round(x * 1e5) / 1e5);
const [only, one] = process.argv.slice(2);
const result: Record<string, Record<string, Hang>> = (() => {
  try {
    return JSON.parse(readFileSync(OUT, 'utf8'));
  } catch {
    return {};
  }
})();

for (const [site, hints] of Object.entries(HINTS)) {
  if (only && only !== site) continue;
  const models = await modelsOf(site);
  const { marks } = JSON.parse(readFileSync(`src/campaigns/frontline/site3d/${site}.json`, 'utf8'));
  result[site] ??= {};
  for (const [id, hint] of Object.entries(hints)) {
    if (one && one !== id) continue;
    const corners: V3[] = (marks.boxes[id] ?? [marks.points[id]]).map(([x, y, z]: number[]) => new V(x, z, -y));
    const mark = mean(corners);
    const cord = models.get(hint.cable)?.find((m) => nameOf(m) === 'Cable') as THREE.Mesh;
    const lines = trianglesOf(cord.geometry);
    const from = (mm: readonly number[]): V3 => v3(mm).divideScalar(1000).add(mark);
    const mine = (models.get(hint.plug ?? hint.cable) ?? [])
      .filter((m) => nameOf(m) !== 'Cable')
      .flatMap((m) => piecesOf(trianglesOf(m.geometry).filter((t) => t[0].distanceTo(mark) < 0.15)))
      .map((p) => ({ p, middle: new THREE.Box3().setFromPoints(p.flat()).getCenter(new V()) }))
      .filter(({ middle }) => hint.pieces.some((mm) => from(mm).distanceTo(middle) < 0.0015));
    if (mine.length !== hint.pieces.length) {
      throw new Error(`${site} ${id}: ${mine.length} of ${hint.pieces.length} pieces found`);
    }
    const all = mine.flatMap(({ p }) => p.flat());
    const lump = from(hint.pieces[0]);
    const cap = capsOf(lines.filter((t) => t[0].distanceTo(lump) < 0.12)).sort((p, q) => p.distanceTo(lump) - q.distanceTo(lump))[0];
    if (!cap) throw new Error(`${site} ${id}: no cable end`);
    const long = hint.length ?? 0.32;
    const lengthOf = (points: V3[]): number => points.reduce((sum, p, i) => (i ? sum + p.distanceTo(points[i - 1]) : 0), 0);
    let count = 1;
    const near = lines.filter((t) => t[0].distanceTo(cap) < 1);
    let last = cableEnd(near, cap, 1);
    for (let k = 2; k < 90 && last && lengthOf(last.rings.map(mean)) < long; k++) {
      const more = cableEnd(near, cap, k);
      // The far cap closes the tube: its ring has no next one
      if (!more || more.rings[k].length < more.rings[1].length) break;
      last = more;
      count = k;
    }
    if (!last) throw new Error(`${site} ${id}: no rings`);
    const rings = last.rings.map(mean);
    const radius = last.rings[count][0].distanceTo(rings[count]);
    const along = rings[1].clone().sub(rings[0]).normalize();
    const socket = hint.socket ? from(hint.socket) : null;
    const out = socket ? lump.clone().sub(socket).normalize() : along;
    const face = socket ?? rings[0].clone().addScaledVector(along, -(hint.back ?? 0));
    const side = socket && Math.abs(along.dot(out)) < 0.8 ? along : Math.abs(along.y) < 0.9 ? new V(0, 1, 0) : new V(1, 0, 0);
    const hang: Hang = {
      cable: hint.cable,
      ...(hint.plug ? { plug: hint.plug } : {}),
      pieces: mine.map(({ middle }) => round(middle)),
      end: round(rings[0]),
      face: round(face),
      out: round(out),
      side: round(side),
      rings: count,
      path: [],
      ...(hint.tip ? { tip: hint.tip } : {}),
      turn: [0, 0, 0, 1],
    };
    const frame = socketFrame(hang);
    const tips = (TIPS[id]?.() ?? []).flatMap(({ geometry }) => trianglesOf(geometry.translate(0, 0, hint.tip ?? 0).applyMatrix4(frame)).flat());
    const seen = new Map([...all, ...tips].map((p) => [p.toArray().map((x) => Math.round(x * 160)).join(), p]));
    const body = [...seen.values()];
    // Everything else around is in the way, plugs that hang already included
    const walls = new Walls();
    const zone = new THREE.Box3().setFromPoints([...rings, face]).expandByScalar(0.16);
    for (const [name, meshes] of models) {
      for (const m of meshes) {
        if (/^(?:Rope|Net|Labels|Vinyl)$/u.test(nameOf(m))) continue;
        const t = trianglesOf(m.geometry);
        const skip = new Set<number>(m === cord ? cableEnd(t, cap, count + 1)?.taken : []);
        if (name === (hint.plug ?? hint.cable) && nameOf(m) !== 'Cable') for (const i of piecesAt(t, hang.pieces).flat()) skip.add(i);
        const tops = new Map<Triangle, number>();
        if (/^(?:Board|TableTop)$/u.test(nameOf(m))) {
          for (const piece of piecesOf(t)) {
            const top = Math.max(...piece.flat().map((p) => p.y));
            for (const abc of piece) tops.set(abc, top);
          }
        }
        t.forEach((abc, i) => {
          if (!skip.has(i) && zone.intersectsTriangle(new THREE.Triangle(...abc))) walls.add(abc, `${name} ${nameOf(m)}`, tops.get(abc));
        });
      }
    }
    for (const [other, h] of Object.entries(result[site])) {
      if (other === id || h.path.length === 0) continue;
      const to = hangMatrix(h);
      for (const m of models.get(h.plug ?? h.cable) ?? []) {
        const t = trianglesOf(m.geometry);
        for (const i of piecesAt(t, h.pieces).flat()) walls.add(t[i].map((p) => p.clone().applyMatrix4(to)), `hanging ${other}`);
      }
    }
    const { path, turn, clear } = settle([...rings].reverse(), radius, body, out, hint, walls);
    const kept = path.filter((_, i) => i % 3 === 0 || i === path.length - 1);
    hang.path = kept.map(round);
    hang.turn = round([turn.x, turn.y, turn.z, turn.w]);
    result[site][id] = hang;
    const goes = hang.path[hang.path.length - 1].map((x, k) => Math.round((x - hang.end[k]) * 1000));
    console.log(site, id, 'cable mm', Math.round(1000 * rings.reduce((s, p, i) => (i ? s + p.distanceTo(rings[i - 1]) : 0), 0)), 'rings', count, 'r', radius.toFixed(4), 'out', round(out).join(), 'moved mm', goes.join(), 'clear mm', (clear * 1000).toFixed(1));
  }
}

writeFileSync(OUT, `${JSON.stringify(result, null, 1).replace(/\[\s+([-\d.,\s]+?)\s+\]/gu, (_, list: string) => `[${list.replace(/\s+/gu, ' ')}]`)}\n`);
