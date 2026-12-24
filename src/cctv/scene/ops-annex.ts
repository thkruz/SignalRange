import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { OPS_ROOM, OPS_WINDOW, ROOM_DOOR, SHELTER_FLOOR } from '../indoor/room-plan';
import { isMesh } from './load-model';

/** The operations room from outside: walls, roof, door and window, in the coordinates of the shelter it is built on to */
export interface OpsAnnex {
  object: Group;
  /** Materials made here, which the yard still has to weather */
  materials: MeshStandardMaterial[];
  /** What the window shows to somebody outside. Hidden while the viewer looks out through it. */
  pane: Object3D;
  setLit(isLit: boolean): void;
}

type Triple = readonly [number, number, number];

/** Outside of the walls. The front stands clear of the shelter's own by the depth of the window reveal. */
const outside = () => ({ west: OPS_ROOM.west - 0.18, east: ROOM_DOOR.x - 0.04, north: OPS_ROOM.north - 0.18, south: OPS_ROOM.south + 0.17 });
let WALL = outside();
let TOP = SHELTER_FLOOR + OPS_ROOM.height;
const RISE = 0.36;
const EAVE = 0.28;
/** Shade baked into the corners of the shelter averages this; the new walls match it */
const SHADE = 0.62;

function finish(geometry: BufferGeometry): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const { count } = flat.getAttribute('position');
  flat.setAttribute('color', new BufferAttribute(new Float32Array(count * 3).fill(SHADE), 3));

  return flat;
}

/** Collects boxes by material and joins each lot into one mesh */
class Builder {
  private readonly lots_ = new Map<string, BufferGeometry[]>();

  add(material: string, geometry: BufferGeometry): void {
    this.lots_.set(material, [...(this.lots_.get(material) ?? []), finish(geometry)]);
  }

  box(material: string, at: Triple, size: Triple, tilt = 0): void {
    const pose = new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(tilt, 0, 0)), new Vector3(1, 1, 1));
    this.add(material, new BoxGeometry(...size).applyMatrix4(pose));
  }

  /** Steel cladding from `a` to `b` along a wall, folded every 25 cm so the sun draws the ribs. `turn` 0 faces south. */
  cladding(a: number, b: number, low: number, high: number, face: number, turn: number): void {
    const count = Math.max(1, Math.round((b - a) / 0.25));
    const pitch = (b - a) / count;
    const line: [number, number][] = [];
    for (let i = 0; i < count; i++) {
      const x = a + i * pitch;
      line.push([x, 0], [x + pitch * 0.56, 0], [x + pitch * 0.66, 0.032], [x + pitch * 0.9, 0.032]);
    }
    line.push([b, 0]);
    const corners: number[] = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const [[x0, o0], [x1, o1]] = [line[i], line[i + 1]];
      corners.push(x0, low, face + o0, x1, low, face + o1, x1, high, face + o1, x0, low, face + o0, x1, high, face + o1, x0, high, face + o0);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3));
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array((corners.length / 3) * 2), 2));
    geometry.computeVertexNormals();
    this.add('WallPaint', geometry.rotateY(turn));
  }

  build(materials: ReadonlyMap<string, MeshStandardMaterial>): Mesh[] {
    return [...this.lots_].map(([name, lot]) => {
      const material = materials.get(name);
      if (!material) throw new Error(`The shelter has no material named ${name}`);
      const mesh = new Mesh(mergeGeometries(lot), material);
      mesh.castShadow = mesh.receiveShadow = true;

      return mesh;
    });
  }
}

/** The room behind the glass, as little of it as shows at 30 meters: ceiling panels, a pale wall, the shapes on it */
function roomPicture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [512, 256];
  const g = canvas.getContext('2d');
  if (g) {
    const paint = (color: string, x: number, y: number, w: number, h: number): void => {
      g.fillStyle = color;
      g.fillRect(x, y, w, h);
    };
    paint('#6b5f4a', 0, 0, 512, 256);
    paint('#3c3a36', 0, 0, 512, 62);
    for (const x of [96, 330]) paint('#fff1d8', x, 22, 92, 20);
    paint('#22303a', 150, 84, 250, 120);
    paint('#0d1a24', 196, 70, 128, 62);
    paint('#5d8f86', 204, 78, 112, 8);
    paint('#8f7a35', 210, 106, 70, 14);
    for (const x of [160, 226, 300, 362]) paint('#365f78', x, 150, 48, 28);
    paint('#3a2a1c', 0, 204, 512, 52);
    paint('#d8cdb8', 0, 0, 512, 16); // the blind
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;

  return map;
}

function walls(b: Builder): void {
  const { west, east, north, south } = WALL;
  const { left, right, sill, head } = OPS_WINDOW;
  const base = SHELTER_FLOOR;
  b.cladding(west, left, base, TOP, south, 0);
  b.cladding(right, east, base, TOP, south, 0);
  b.cladding(left, right, base, sill, south, 0);
  b.cladding(left, right, head, TOP, south, 0);
  b.cladding(-east, -west, base, TOP, -north, Math.PI);
  b.cladding(north, south, base, TOP, -west, -Math.PI / 2);
  b.cladding(-south, -1.7, base, TOP, east, Math.PI / 2);
  b.cladding(1.7, -north, base, TOP, east, Math.PI / 2);
  const [x, z, w, d] = [(west + east) / 2, (north + south) / 2, east - west, south - north];
  b.box('Concrete', [x - 0.1, 0.06, z], [w + 0.35, 0.24, d + 0.45]);
  for (const s of [west + 0.4, (west + east) / 2, east - 0.5]) b.box('Galvanized', [s, 0.24, z], [0.16, 0.12, d - 0.1]);
  for (const [cx, cz] of [
    [west, north],
    [west, south],
    [east - 0.03, south],
    [east - 0.03, north],
  ])
    b.box('RoofPaint', [cx, (base + TOP) / 2, cz], [0.11, TOP - base, 0.11]);
  for (const s of [north - 0.015, south + 0.015]) b.box('RoofPaint', [x, base + 0.05, s], [w + 0.06, 0.1, 0.05]);
  b.box('RoofPaint', [west - 0.015, base + 0.05, z], [0.05, 0.1, d + 0.06]);
}

function roof(b: Builder): void {
  const { west, east, north, south } = WALL;
  const [mid, half] = [(north + south) / 2, (south - north) / 2 + EAVE];
  const [from, to] = [west - 0.25, east];
  const [x, w] = [(from + to) / 2, to - from];
  const run = Math.hypot(half, RISE);
  const tilt = Math.atan2(RISE, half);
  for (const s of [-1, 1]) {
    const [y, z] = [TOP + 0.02 + RISE / 2, mid + (s * half) / 2];
    b.box('RoofPaint', [x, y, z], [w, 0.035, run], s * tilt);
    for (let i = 0; i * 0.525 < w; i++) b.box('RoofPaint', [from + 0.03 + i * 0.525, y + 0.035, z], [0.028, 0.045, run], s * tilt);
    b.box('RoofPaint', [x, TOP - 0.02, mid + s * (half + 0.01)], [w, 0.13, 0.02]);
  }
  b.box('RoofPaint', [x, TOP + RISE + 0.06, mid], [w, 0.025, 0.22]);
  // Gables: the east one closes the step down to the shelter's roof
  const gable = (at: number, turn: number): void => {
    const g = new BufferGeometry();
    const r = half - EAVE;
    g.setAttribute('position', new BufferAttribute(new Float32Array([-r, 0, 0, r, 0, 0, 0, RISE + 0.02, 0]), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(6), 2));
    g.computeVertexNormals();
    b.add('WallPaint', g.rotateY(turn).translate(at, TOP - 0.01, mid));
  };
  gable(west - 0.005, -Math.PI / 2);
  gable(east - 0.005, Math.PI / 2);
}

function windowFrame(b: Builder): void {
  const { left, right, sill, head } = OPS_WINDOW;
  const [x, y, w, h] = [(left + right) / 2, (sill + head) / 2, right - left, head - sill];
  const z = WALL.south + 0.03;
  for (const s of [-1, 1]) {
    b.box('RoofPaint', [x + s * (w / 2 + 0.035), y, z], [0.07, h + 0.14, 0.07]);
    b.box('RoofPaint', [x, y + s * (h / 2 + 0.035), z], [w, 0.07, 0.07]);
  }
  b.box('RoofPaint', [x, sill - 0.08, z + 0.03], [w + 0.2, 0.025, 0.13]);
}

/** The outside door is in the west wall, beside the window */
function door(b: Builder): void {
  const [x, z, base] = [WALL.west - 0.035, OPS_ROOM.entryZ, SHELTER_FLOOR];
  b.box('RoofPaint', [x, base + 1.06, z], [0.09, 2.18, 1.12]);
  b.box('DoorPaint', [x - 0.04, base + 1.04, z], [0.05, 2.06, 0.96]);
  b.box('Dark', [x - 0.07, base + 1.6, z], [0.012, 0.46, 0.26]);
  b.box('Steel', [x - 0.075, base + 1.02, z + 0.4], [0.03, 0.2, 0.055]);
  b.box('Steel', [x - 0.12, base + 1.02, z + 0.34], [0.02, 0.02, 0.15]);
  b.box('RoofPaint', [x - 0.3, base + 2.32, z], [0.62, 0.04, 1.4]);
  b.box('Dark', [x - 0.05, base + 2.02, z - 0.72], [0.12, 0.22, 0.18]);
  b.box('LampGlow', [x - 0.115, base + 1.99, z - 0.72], [0.02, 0.14, 0.14]);
  b.box('Galvanized', [x - 0.62, 0.22, z], [1.1, 0.05, 1.5]);
  b.box('Galvanized', [x - 1.32, 0.09, z], [0.32, 0.04, 1.3]);
  for (const s of [-0.72, 0.72]) {
    for (const o of [0.15, 1.08]) b.add('Galvanized', new CylinderGeometry(0.021, 0.021, 1.22, 10).translate(x - o, 0.61, z + s));
    for (const y of [0.72, 1.22]) b.box('Galvanized', [x - 0.6, y, z + s], [1, 0.036, 0.036]);
  }
}

export function buildOpsAnnex(shelter: Object3D): OpsAnnex {
  WALL = outside();
  TOP = SHELTER_FLOOR + OPS_ROOM.height;
  const materials = new Map<string, MeshStandardMaterial>();
  shelter.traverse((o) => {
    if (isMesh(o)) for (const m of [o.material].flat() as MeshStandardMaterial[]) materials.set(m.name, m);
  });
  const b = new Builder();
  walls(b);
  roof(b);
  windowFrame(b);
  door(b);
  const object = new Group();
  object.name = 'OpsAnnex';
  object.add(...b.build(materials));

  const { left, right, sill, head, glassZ } = OPS_WINDOW;
  const map = roomPicture();
  const glass = new MeshStandardMaterial({ name: 'RoomGlass', color: 0x0b0f10, roughness: 0.06, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 });
  const pane = new Mesh(new PlaneGeometry(right - left, head - sill).translate((left + right) / 2, (sill + head) / 2, glassZ), glass);
  pane.name = 'OpsWindowPane';
  object.add(pane);

  return {
    object,
    materials: [glass],
    pane,
    // Office light is weak beside the sun, and bright beside a yard lamp
    setLit: (isLit) => {
      glass.emissiveIntensity = isLit ? 1.5 : 0.12;
    },
  };
}
