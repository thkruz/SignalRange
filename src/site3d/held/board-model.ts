/**
 * @file board-model - A plain hardboard clipboard with a steel clip, in meters, facing +z
 */

import * as THREE from 'three';

/** Letter-size board, about 9 x 12.6 inches */
export const BOARD = { width: 0.23, height: 0.32, thick: 0.0032 };
export const PAPER = { width: 0.208, height: 0.276, middle: -0.011 };
/** The part of the sheet under the clip, which is not written on */
const UNDER_CLIP = 0.021;
/** The face of the top sheet */
const FACE = BOARD.thick + 0.0012;

/** Corners of the free part of the sheet: top left, top right, bottom right, bottom left */
export function sheetCorners(): THREE.Vector3[] {
  const [x, top, foot] = [PAPER.width / 2, PAPER.middle + PAPER.height / 2 - UNDER_CLIP, PAPER.middle - PAPER.height / 2];

  return [
    [-x, top],
    [x, top],
    [x, foot],
    [-x, foot],
  ].map(([px, py]) => new THREE.Vector3(px, py, FACE));
}

/** Corners of the board, for the pointer */
export function boardCorners(): THREE.Vector3[] {
  const [x, y] = [BOARD.width / 2, BOARD.height / 2];

  return [
    [-x, y],
    [x, y],
    [x, -y],
    [-x, -y],
  ].map(([px, py]) => new THREE.Vector3(px, py, BOARD.thick));
}

function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const [x, y] = [w / 2, h / 2];
  s.moveTo(-x + r, -y)
    .lineTo(x - r, -y)
    .absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);

  return s;
}

function canvasTexture(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void, isColor = true): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d');
  if (c) paint(c);
  const t = new THREE.CanvasTexture(canvas);
  if (isColor) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;

  return t;
}

/** Pressed wood fiber: short fine strokes in every direction over an even brown */
function hardboard(): THREE.CanvasTexture {
  let seed = 7;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;

    return seed / 2147483647;
  };

  return canvasTexture(1024, 1424, (c) => {
    c.fillStyle = '#5f4522';
    c.fillRect(0, 0, 1024, 1424);
    for (let i = 0; i < 260; i++) {
      const [x, y, r] = [rnd() * 1024, rnd() * 1424, 40 + rnd() * 150];
      const spot = c.createRadialGradient(x, y, 0, x, y, r);
      const tone = rnd() > 0.5 ? '34,22,10' : '146,110,66';
      spot.addColorStop(0, `rgba(${tone},0.07)`);
      spot.addColorStop(1, `rgba(${tone},0)`);
      c.fillStyle = spot;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 26000; i++) {
      const [x, y, a, l] = [rnd() * 1024, rnd() * 1424, rnd() * Math.PI, 3 + rnd() * 13];
      c.strokeStyle = rnd() > 0.5 ? `rgba(32,20,11,${0.08 + rnd() * 0.2})` : `rgba(182,142,88,${0.05 + rnd() * 0.17})`;
      c.lineWidth = 0.6 + rnd() * 0.9;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
  });
}

/** A soft dark patch: `soft` is how far the edge fades, as a share of the picture */
function shade(soft: number, alpha: number): THREE.CanvasTexture {
  return canvasTexture(256, 256, (c) => {
    c.filter = `blur(${256 * soft * 0.4}px)`;
    c.fillStyle = `rgba(0,0,0,${alpha})`;
    c.fillRect(256 * soft, 256 * soft, 256 * (1 - 2 * soft), 256 * (1 - 2 * soft));
  });
}

/** A strip of sheet steel bent along `line` (y, z pairs), with rounded corners at its first and last end */
function bentSteel(line: readonly (readonly [number, number])[], width: number, gauge: number, round: readonly [number, number]): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(
    line.map(([y, z]) => new THREE.Vector3(0, y, z)),
    false,
    'centripetal'
  );
  const long = curve.getLength();
  const steps = 64;
  const edge = gauge * 0.4;
  /** How much a corner of radius r takes off the side, this far from the end */
  const cut = (r: number, far: number): number => (far < r ? r - Math.sqrt(r * r - (r - far) ** 2) : 0);
  // Closely spaced toward the ends, where the corners are
  const rings = Array.from({ length: steps + 1 }, (_, i) => {
    const t = (1 - Math.cos((Math.PI * i) / steps)) / 2;
    const p = curve.getPointAt(t);
    const d = curve.getTangentAt(t);
    const half = width / 2 - cut(round[0], t * long) - cut(round[1], (1 - t) * long);

    return [
      [-half + edge, gauge],
      [half - edge, gauge],
      [half, gauge - edge],
      [half, edge],
      [half - edge, 0],
      [-half + edge, 0],
      [-half, edge],
      [-half, gauge - edge],
    ].map(([x, off]) => [x, p.y - d.z * off, p.z + d.y * off]);
  });
  const at: number[] = [];
  const index: number[] = [];
  for (let side = 0; side < 8; side++) {
    for (const [i, ring] of rings.entries()) {
      at.push(...ring[side], ...ring[(side + 1) % 8]);
      const a = at.length / 3 - 2;
      if (i > 0) index.push(a - 2, a - 1, a, a - 1, a + 1, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  g.computeVertexNormals();

  return g;
}

export interface BoardModel {
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  wood: THREE.MeshStandardMaterial;
  dispose(): void;
}

export function buildBoard(): BoardModel {
  const group = new THREE.Group();
  const wood = hardboard();
  wood.repeat.set(1 / BOARD.width, 1 / BOARD.height);
  wood.offset.set(0.5, 0.5);
  const board = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.5, metalness: 0 });
  const edge = new THREE.MeshStandardMaterial({ color: 0x3b2a1d, roughness: 0.8 });
  const paper = new THREE.MeshStandardMaterial({ color: 0xf2f1ec, roughness: 0.94 });
  const under = new THREE.MeshStandardMaterial({ color: 0xdedcd4, roughness: 0.95 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc3c6c9, roughness: 0.27, metalness: 1, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: 0x8d9194, roughness: 0.4, metalness: 1 });
  const add = (g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], at: [number, number, number] = [0, 0, 0], turn = 0): THREE.Mesh => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(...at);
    mesh.rotation.z = turn;
    group.add(mesh);

    return mesh;
  };
  const bevel = 0.0006;
  add(
    new THREE.ExtrudeGeometry(roundedRect(BOARD.width - bevel * 2, BOARD.height - bevel * 2, 0.011), {
      depth: BOARD.thick - bevel * 2,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: 3,
      curveSegments: 10,
    }),
    [board, edge],
    [0, 0, bevel]
  );

  // Sheets, the lower ones a hair out of line; soft contact shade under the stack
  const soft = [shade(0.08, 0.6), shade(0.16, 0.75)];
  const flat = (w: number, h: number, map: THREE.Texture, at: [number, number, number]): void => {
    const m = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, fog: false });
    add(new THREE.PlaneGeometry(w, h), m, at).renderOrder = 1;
  };
  flat(PAPER.width * 1.12, PAPER.height * 1.1, soft[0], [0.001, PAPER.middle - 0.002, BOARD.thick + 0.0001]);
  add(new THREE.BoxGeometry(PAPER.width, PAPER.height, 0.0004), under, [0.0011, PAPER.middle - 0.0012, BOARD.thick + 0.0003], -0.0035);
  add(new THREE.BoxGeometry(PAPER.width, PAPER.height, 0.0006), paper, [0, PAPER.middle, FACE - 0.0003]);

  // Clip: base plate with two rivets, the bent spring jaw, and the thumb lever
  const top = BOARD.height / 2;
  const jaw = top - 0.0225;
  flat(0.128, 0.03, soft[1], [0, jaw - 0.015, FACE + 0.0002]);
  add(new THREE.ExtrudeGeometry(roundedRect(0.122, 0.021, 0.004), { depth: 0.0008, bevelSize: 0.0003, bevelThickness: 0.0003, bevelSegments: 2 }), dark, [
    0,
    top - 0.0135,
    BOARD.thick,
  ]);
  for (const x of [-0.0555, 0.0555]) {
    const rivet = add(new THREE.SphereGeometry(0.0031, 20, 10), steel, [x, top - 0.0135, BOARD.thick + 0.001]);
    rivet.scale.z = 0.45;
  }
  const z = FACE;
  add(
    bentSteel(
      [
        [-0.0135, z + 0.0032],
        [-0.0108, z + 0.0002],
        [-0.007, z + 0.0016],
        [-0.001, z + 0.0068],
        [0.006, z + 0.0092],
        [0.0125, z + 0.0068],
        [0.0155, z + 0.0018],
      ],
      0.1,
      0.0009,
      [0.002, 0.004]
    ),
    steel,
    [0, jaw, 0]
  );
  add(
    bentSteel(
      [
        [-0.001, z + 0.0082],
        [0.007, z + 0.0108],
        [0.016, z + 0.0112],
        [0.0245, z + 0.0132],
        [0.0268, z + 0.0158],
      ],
      0.04,
      0.0011,
      [0.001, 0.009]
    ),
    steel,
    [0, jaw, 0]
  );

  const materials = [board, edge, paper, under, steel, dark];
  for (const m of materials) m.fog = false;

  return {
    group,
    materials,
    wood: board,
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          for (const m of [o.material].flat()) m.dispose();
        }
      });
      for (const t of [wood, ...soft]) t.dispose();
    },
  };
}
