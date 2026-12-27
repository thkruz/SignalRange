/**
 * @file yard-scene - Draws Riley's back yard: lawn, stone wall, trees and hills, the folding table, and the sun
 * @description Nothing here is baked. One sun with shadows lights the lawn, the furniture and the equipment alike.
 */

import { indexEach } from '@app/graphics/index-each';
import type { FurnishedRoom } from '@app/ham/ui/bench3d/places';
import type { SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import * as THREE from 'three';
import { loadPicture } from '../../../cctv/indoor/prepare';
import { openShackItems, shackModels } from './shack-items';
import { isMesh, openModel, type PlantedTree, SHACK_ASSETS, shackAir, sky, trees } from './shack-room';
import { shadeContacts } from './shack-scene';
import { POST, RAISED_MAST, yardCatalog } from './yard-place';

const YARD_ASSETS = '/cctv/ham/yard/';
/** Toward the sun: the afternoon, over the player's left shoulder */
const SUN = new THREE.Vector3(-0.56, 0.62, 0.55).normalize();
/** Half of the square the sun's shadows cover, and its middle */
const SHADE = 11;
const SHADED = new THREE.Vector3(0.4, 0, -5);
const LAWN_RADIUS = 72;
const TUFTS = 26000;

/** Which picture, x, z, scale, and turned the other way round. Behind the wall, and round the back of the player. */
const PLANTED: readonly PlantedTree[] = [
  [0, -8.8, -15.5, 1.5],
  [1, -14.5, -14, 1.7, true],
  [2, -12, -20, 1.9],
  [1, 11.8, -17, 1.6],
  [0, 16.5, -14.5, 1.75, true],
  [2, 19, -22, 2, true],
  [3, -17, -26, 2.3],
  [4, -21, -23, 2.6],
  [5, 24, -26, 2.5],
  [1, -20, -4, 1.9],
  [2, 21, -5, 1.8],
  [0, -18, 9, 1.8],
  [1, 18, 10, 1.9, true],
  [2, -8, 19, 1.8],
  [0, 3, 21, 1.9],
  [1, 11, 19, 1.7],
];

/** A small random number generator, so that the yard is the same each time */
function dice(seed: number): () => number {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How trodden the grass is, 0 to 1: where one stands at the table, and the way to the antennas and the gate */
const WORN_GLSL = /* glsl */ `
float worn(vec2 p, float n){
  float table = 1. - smoothstep(.35, 1.15, length((p - vec2(.05, -.35)) * vec2(.72, 1.3)) + n * .35);
  float bend = 1.05 + .55 * sin(p.y * .32);
  float path = (1. - smoothstep(.12, .5, abs(p.x - bend - (p.y + 1.6) * -.12) + n * .3)) * smoothstep(-1., -2.2, p.y) * smoothstep(-13.4, -12.2, p.y);
  return max(table * .8, path * .5);
}`;
const NOISE_GLSL = /* glsl */ `
float spot2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cloud(vec2 p){ vec2 i = floor(p), f = fract(p); f *= f * (3. - 2. * f);
  return mix(mix(spot2(i), spot2(i + vec2(1., 0.)), f.x), mix(spot2(i + vec2(0., 1.)), spot2(i + vec2(1., 1.)), f.x), f.y); }`;

function lawn(map: THREE.Texture, normalMap: THREE.Texture): THREE.Mesh {
  const geometry = new THREE.CircleGeometry(LAWN_RADIUS, 96).rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({ name: 'Lawn', map, normalMap, roughness: 1 });
  material.normalScale.setScalar(0.7);
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vYard;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvYard = position.xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vYard;\n${NOISE_GLSL}\n${WORN_GLSL}`).replace(
      '#include <map_fragment>',
      /* glsl */ `
        // Three sizes of the same picture, turned against each other, so no tile is seen to repeat
        vec2 q = mat2(.829, -.559, .559, .829) * vYard;
        vec2 r = mat2(.342, .940, -.940, .342) * vYard;
        float big = cloud(vYard * .16) * .6 + cloud(q * .47) * .4;
        float mid = cloud(r * 1.3) * .6 + cloud(q * 3.1) * .4;
        vec3 turf = mix(texture2D(map, vYard / 1.7).rgb, texture2D(map, q / 2.9).rgb, smoothstep(.35, .65, mid));
        turf = mix(turf, texture2D(map, r / 11.).rgb, smoothstep(8., 40., length(vYard)) * .55);
        float light = dot(turf, vec3(.3, .6, .1));
        turf = mix(vec3(light) * vec3(1.04, 1.02, .62), turf, .62);
        turf *= mix(vec3(.74, .80, .72), vec3(1.22, 1.14, .92), big) * mix(.86, 1.12, mid);
        float w = worn(vYard, mid);
        vec3 earth = vec3(.165, .125, .078) * (.7 + 2.4 * light);
        diffuseColor.rgb = mix(turf, earth, w * smoothstep(.2, .75, mid + w * .45));`
    );
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;

  return mesh;
}

/** Standing blades of mown grass, thinner where people walk */
function blades(): THREE.InstancedMesh {
  const random = dice(7);
  const position: number[] = [];
  const color: number[] = [];
  for (let i = 0; i < 9; i++) {
    const a = random() * Math.PI * 2;
    const [x, z, h, w, lean] = [(random() - 0.5) * 0.12, (random() - 0.5) * 0.12, 0.03 + random() * 0.04, 0.0024 + random() * 0.0014, 0.012 + random() * 0.03];
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    const at = (side: number, t: number): number[] => [x - cz * w * side * (1 - t * 0.8) + cx * lean * t * t, h * t, z + cx * w * side * (1 - t * 0.8) + cz * lean * t * t];
    for (const corner of [
      [-1, 0],
      [1, 0],
      [1, 0.55],
      [-1, 0],
      [1, 0.55],
      [-1, 0.55],
      [-1, 0.55],
      [1, 0.55],
      [0, 1],
    ]) {
      position.push(...at(corner[0], corner[1]));
      const c = 0.55 + 0.45 * corner[1];
      color.push(c, c, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  // They take the light of the ground they stand on
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      Array.from({ length: position.length }, (_, i) => (i % 3 === 1 ? 1 : 0)),
      3
    )
  );
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  // The back of a blade would turn its normal down
  material.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
  };
  const mesh = new THREE.InstancedMesh(indexEach(geometry), material, TUFTS);
  const m = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0);
  const turn = new THREE.Quaternion();
  const tone = new THREE.Color();
  for (let i = 0; i < TUFTS; ) {
    const isNear = i < TUFTS * 0.6;
    const x = isNear ? -3 + random() * 6.5 : -9 + random() * 18;
    const z = isNear ? -6 + random() * 7 : -12 + random() * 15;
    const isTrodden = Math.hypot((x - 0.05) * 0.72, (z + 0.35) * 1.3) < 0.62 || (Math.abs(x - 1.05 - 0.55 * Math.sin(z * 0.32) + (z + 1.6) * 0.12) < 0.25 && z < -1.5);
    if (isTrodden && random() < 0.8) continue;
    const s = (0.65 + random() * 0.7) * (isTrodden ? 0.6 : 1);
    mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, -0.004, z), turn.setFromAxisAngle(up, random() * 6.28), new THREE.Vector3(s, s, s)));
    const dry = random() ** 2;
    mesh.setColorAt(i, tone.setRGB(0.125 + dry * 0.13, 0.19 + dry * 0.05, 0.05 + dry * 0.04));
    i++;
  }
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  return mesh;
}

/** Weeds and longer grass at the feet of the wall, the shed and the posts */
async function weeds(): Promise<THREE.Group> {
  const kit = await openModel(`${YARD_ASSETS}yard-plants.glb`);
  kit.updateMatrixWorld(true);
  const random = dice(23);
  const group = new THREE.Group();
  const spots: [number, number, number][] = [];
  for (let i = 0; i < 260; i++) spots.push([-12.5 + random() * 25.5, -11.85 + random() * 0.45, 0.9 + random() * 0.9]);
  for (let i = 0; i < 40; i++) spots.push([-6.6 + random() * 2.7, -7.2 + random() * 0.35, 0.7 + random() * 0.6]);
  for (let i = 0; i < 130; i++) spots.push([-8 + random() * 16, -11 + random() * 9.2, 0.35 + random() * 0.4]);
  for (const [k, plant] of [...kit.children].entries()) {
    plant.traverse((o) => {
      if (!isMesh(o)) return;
      const material = o.material as THREE.MeshStandardMaterial;
      Object.assign(material, { transparent: false, depthWrite: true, alphaTest: 0.4, alphaToCoverage: true, side: THREE.DoubleSide });
      const mine = spots.filter((_, i) => i % kit.children.length === k);
      const mesh = new THREE.InstancedMesh(o.geometry, material, mine.length);
      const m = new THREE.Matrix4();
      const up = new THREE.Vector3(0, 1, 0);
      for (const [i, [x, z, s]] of mine.entries()) {
        m.compose(new THREE.Vector3(x, -0.01, z), new THREE.Quaternion().setFromAxisAngle(up, random() * 6.28), new THREE.Vector3(s, s, s));
        mesh.setMatrixAt(i, m.multiply(o.matrixWorld));
      }
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
    });
  }

  return group;
}

/** Meadow, woods and far hills, all the way round */
function hills(picture: THREE.Texture): THREE.Mesh {
  const radius = 90;
  const height = (radius * 2 * Math.PI * 1047) / 8192;
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.wrapS = THREE.RepeatWrapping;
  picture.repeat.set(-1, 1);
  const geometry = new THREE.CylinderGeometry(radius, radius, height, 96, 1, true);
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  const material = new THREE.MeshBasicMaterial({ map: picture, side: THREE.BackSide, alphaTest: 0.4, alphaToCoverage: true, fog: false });
  material.color.setRGB(1.25, 1.28, 1.2);
  // The photo has bright sky between the needles at the tops of the trees, and white haze on the ridges: against our darker sky both look like snow.
  // Only sky and haze have this much blue; the dry grass does not.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      float pale = smoothstep(0.14, 0.42, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.36, 0.42, 0.44), pale);`
    );
  };
  const mesh = new THREE.Mesh(geometry, material);
  // The top of the meadow in the picture is a little over the edge of the lawn
  mesh.position.y = height / 2 - height * 0.235;
  mesh.rotation.y = THREE.MathUtils.degToRad(68);

  return mesh;
}

const tube = (points: readonly Vec3[], radius: number, material: THREE.Material, segments = 24): THREE.Mesh => {
  const path = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(...p)),
    false,
    'centripetal'
  );
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(path, segments, radius, 8), material);
  mesh.castShadow = mesh.receiveShadow = true;

  return mesh;
};

/** A white folding table of molded plastic on a gray steel frame, 1.83 by 0.76 m */
export function foldingTable([w, h, d]: Vec3): THREE.Group {
  const table = new THREE.Group();
  const grain = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  const c = grain.getContext('2d');
  if (c) {
    const random = dice(3);
    const picture = c.createImageData(256, 256);
    for (let i = 0; i < picture.data.length; i += 4) picture.data.set([...Array(3).fill(120 + random() * 90), 255], i);
    c.putImageData(picture, 0, 0);
  }
  const bump = Object.assign(new THREE.CanvasTexture(grain), { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  bump.repeat.set(5, 5);
  const plastic = new THREE.MeshStandardMaterial({ name: 'Table top', color: '#cfcec6', roughness: 0.62, bumpMap: bump, bumpScale: 0.35 });
  const steel = new THREE.MeshStandardMaterial({ name: 'Table frame', color: '#5d6164', roughness: 0.42, metalness: 0.55 });
  const top = 0.042;
  const edge = 0.008;
  const [x, y, r] = [w / 2 - edge, d / 2 - edge, 0.045];
  const outline = new THREE.Shape()
    .moveTo(-x + r, -y)
    .lineTo(x - r, -y)
    .quadraticCurveTo(x, -y, x, -y + r)
    .lineTo(x, y - r)
    .quadraticCurveTo(x, y, x - r, y)
    .lineTo(-x + r, y)
    .quadraticCurveTo(-x, y, -x, y - r)
    .lineTo(-x, -y + r)
    .quadraticCurveTo(-x, -y, -x + r, -y);
  const slab = new THREE.ExtrudeGeometry(outline, { depth: top - 2 * edge, bevelEnabled: true, bevelSize: edge, bevelThickness: edge, bevelSegments: 4, curveSegments: 8 });
  const board = new THREE.Mesh(slab.rotateX(-Math.PI / 2).translate(0, h - top + edge, 0), plastic);
  board.castShadow = board.receiveShadow = true;
  table.add(board);
  const under = h - top - 0.012;
  for (const side of [-1, 1]) {
    table.add(
      tube(
        [
          [-w / 2 + 0.1, under, side * (d / 2 - 0.07)],
          [w / 2 - 0.1, under, side * (d / 2 - 0.07)],
        ],
        0.011,
        steel,
        1
      )
    );
    const leg = side * (w / 2 - 0.24);
    const foot = side * (w / 2 - 0.16);
    const deep = d / 2 - 0.1;
    // Each pair of legs is one bent tube, with a bar between them and a folding brace to the middle
    for (const z of [-deep, deep]) {
      table.add(
        tube(
          [
            [leg, under, z],
            [foot, 0.012, z],
          ],
          0.0125,
          steel,
          1
        )
      );
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.03, 12), new THREE.MeshStandardMaterial({ color: '#26282a', roughness: 0.8 }));
      cap.position.set(foot, 0.014, z);
      table.add(cap);
    }
    const bar = (t: number): number => leg + (foot - leg) * t;
    table.add(
      tube(
        [
          [leg, under, -deep],
          [leg, under, deep],
        ],
        0.0125,
        steel,
        1
      )
    );
    table.add(
      tube(
        [
          [bar(0.72), under * 0.28, -deep],
          [bar(0.72), under * 0.28, deep],
        ],
        0.0095,
        steel,
        1
      )
    );
    table.add(
      tube(
        [
          [bar(0.42), under * 0.58, 0],
          [side * 0.3, under, 0],
        ],
        0.008,
        steel,
        1
      )
    );
    table.add(
      tube(
        [
          [bar(0.42), under * 0.58, -deep],
          [bar(0.42), under * 0.58, deep],
        ],
        0.0095,
        steel,
        1
      )
    );
  }

  return table;
}

/** From the middle of the wire to the insulator at its end */
export const WIRE_END = 2.95;

export async function yardWood(): Promise<THREE.Texture> {
  const found = await loadPicture(`${SHACK_ASSETS}textures/raw_wooden_floor_01.webp`);
  found.wrapS = found.wrapT = THREE.RepeatWrapping;
  found.colorSpace = THREE.SRGBColorSpace;

  return found;
}

/** A square post of gray wood with a screw eye, and the rope of the antenna made fast on it. `toward`: the side of the wire. */
export function yardPost(wood: THREE.Texture, [w, h]: Vec3, toward: number, wireEnd: Vec3): THREE.Group {
  const group = new THREE.Group();
  const own = wood.clone();
  own.repeat.set(0.35, 0.35);
  const geometry = new THREE.BoxGeometry(w, h, w).translate(0, h / 2, 0);
  const [at, uv] = [geometry.getAttribute('position'), geometry.getAttribute('uv')];
  const normal = geometry.getAttribute('normal');
  // The grain goes up the post
  for (let i = 0; i < uv.count; i++) uv.setXY(i, at.getY(i) * 1.4, (Math.abs(normal.getX(i)) > 0.5 ? at.getZ(i) : at.getX(i)) * 2 + toward * 0.3);
  const body = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ name: 'Post', map: own, roughness: 0.92, color: '#d8cdb8' }));
  own.repeat.set(1, 1);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(w * 0.76, 0.05, 4).rotateY(Math.PI / 4).translate(0, h + 0.025, 0), body.material);
  const rope = new THREE.MeshStandardMaterial({ name: 'Rope', color: '#c9c3b0', roughness: 0.95 });
  const steel = new THREE.MeshStandardMaterial({ name: 'Eye', color: '#8d9194', roughness: 0.4, metalness: 0.9 });
  const face = (toward * w) / 2;
  const eyeY = wireEnd[1] + 0.12;
  const eye = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.005, 8, 20), steel);
  eye.position.set(face + toward * 0.03, eyeY, 0);
  const cleat = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.15, 0.02), steel);
  cleat.position.set(face + toward * 0.018, 1.25, 0);
  const [ex, ey] = [face + toward * 0.03, eyeY];
  group.add(
    body,
    cap,
    eye,
    cleat,
    tube([wireEnd, [(wireEnd[0] + ex) / 2, (wireEnd[1] + ey) / 2 - 0.018, 0], [ex, ey, 0]], 0.003, rope),
    tube(
      [
        [ex, ey, 0],
        [ex + toward * 0.012, ey - 0.4, 0.004],
        [ex + toward * 0.004, 1.9, 0.006],
        [ex, 1.27, 0.004],
      ],
      0.003,
      rope
    ),
    ...[1.2, 1.215, 1.285, 1.3].map((y) => {
      const turn = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0032, 6, 16).rotateX(Math.PI / 2), rope);
      turn.position.set(face + toward * 0.018, y, 0);

      return turn;
    })
  );
  group.traverse((o) => {
    if (isMesh(o)) o.castShadow = o.receiveShadow = true;
  });

  return group;
}

/** Slides the sections of the mast up, and ties it down with six ropes */
export function raiseMast(mast: THREE.Object3D): void {
  for (const [i, travel] of [1.05, 2.1, 3.15].entries()) {
    const section = mast.getObjectByName(`Section_${i + 1}`);
    if (section) section.position.y += travel / (section.parent?.getWorldScale(new THREE.Vector3()).y || 1);
  }
  const rope = new THREE.MeshStandardMaterial({ name: 'Guy', color: '#d9d2bd', roughness: 0.95 });
  const peg = new THREE.MeshStandardMaterial({ name: 'Peg', color: '#9a9da0', roughness: 0.4, metalness: 0.8 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const [x, z] = [Math.cos(a) * 1.9, Math.sin(a) * 1.9];
    for (const [k, height] of [1.9, 3.95].entries())
      mast.add(
        tube(
          [
            [Math.cos(a) * 0.02, height, Math.sin(a) * 0.02],
            [x + k * 0.02, 0.05, z],
          ],
          0.002,
          rope,
          1
        )
      );
    const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.004, 0.2, 8), peg);
    stake.position.set(x + Math.cos(a) * 0.01, 0.02, z + Math.sin(a) * 0.01);
    stake.rotation.set(Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4);
    stake.castShadow = true;
    mast.add(stake);
  }
}

function addSun(scene: THREE.Scene): void {
  const sun = new THREE.DirectionalLight('#fff1d8', 3.5);
  sun.position.copy(SHADED).addScaledVector(SUN, 30);
  sun.target.position.copy(SHADED);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(4096);
  Object.assign(sun.shadow, { radius: 2.2, bias: -0.0004, normalBias: 0.012 });
  Object.assign(sun.shadow.camera, { left: -SHADE, right: SHADE, top: SHADE, bottom: -SHADE, near: 5, far: 60 });
  scene.add(sun, sun.target, new THREE.HemisphereLight('#cfe2f7', '#6d7a45', 0.75));
}

export async function furnishYard(scene: THREE.Scene, renderer: THREE.WebGLRenderer, skip: ReadonlySet<string>, layout: SiteLayout): Promise<FurnishedRoom> {
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const picture = async (name: string, isColor = false): Promise<THREE.Texture> => {
    const found = await loadPicture(`${SHACK_ASSETS}textures/${name}.webp`);
    found.wrapS = found.wrapT = THREE.RepeatWrapping;
    found.anisotropy = anisotropy;
    if (isColor) found.colorSpace = THREE.SRGBColorSpace;

    return found;
  };
  const open = await shackModels(anisotropy);
  const drawn = new Set([...skip, ...layout.items.filter((i) => i.model === 'yard-post' || i.baked).map((i) => i.part)]);
  const [items, turf, turfNormal, dome, horizon, wood, wild, cards] = await Promise.all([
    openShackItems(open, drawn, layout, yardCatalog),
    picture('lawn', true),
    picture('lawn-normal'),
    picture('sky', true),
    loadPicture('/cctv/vermont/horizon_color.webp'),
    picture('raw_wooden_floor_01', true),
    weeds(),
    trees((name) => picture(name, true), PLANTED, -0.05, [0, -1]),
  ]);
  if (items.missing.length > 0) console.warn('Not in the yard, their models did not load:', items.missing.join(', '));
  const [far, above, grass] = [hills(horizon), sky(dome), blades()];
  scene.fog = new THREE.Fog(shackAir().color, 25, 330);
  addSun(scene);
  scene.add(lawn(turf, turfNormal), above, far, grass, wild, ...cards, items.group);

  const bench = layout.items.find((i) => i.model === 'yard-table');
  if (bench) {
    const table = foldingTable(yardCatalog['yard-table'].size);
    table.position.set(...bench.at);
    scene.add(table);
  }
  const wire = layout.items.find((i) => i.model === 'wire-dipole');
  for (const item of layout.items.filter((i) => i.part.startsWith(POST))) {
    if (!wire) break;
    const toward = Math.sign(wire.at[0] - item.at[0]);
    const made = yardPost(wood, yardCatalog['yard-post'].size, toward, [wire.at[0] - toward * WIRE_END - item.at[0], wire.at[1] + 0.025, 0]);
    made.position.set(...item.at);
    scene.add(made);
  }
  const mast = items.parts.get(RAISED_MAST);
  if (mast) raiseMast(mast);

  // The first picture of the scene already needs the shadows
  renderer.shadowMap.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const light = pmrem.fromScene(scene, 0.01, 0.05, 150, { position: new THREE.Vector3(0.1, 1.3, -0.6) });
  scene.environment = light.texture;
  scene.environmentIntensity = 0.55;
  renderer.shadowMap.needsUpdate = true;
  pmrem.dispose();
  const overlays: THREE.Object3D[] = [above, far, grass, wild, ...cards];

  return {
    model: (name) => open(name).catch(() => null),
    overlays,
    contactShading: (camera) => shadeContacts(scene, camera, overlays),
    dispose: () => {
      scene.traverse((o) => {
        const { geometry, material } = o as Partial<THREE.Mesh>;
        geometry?.dispose();
        for (const m of [material ?? []].flat()) {
          for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
          m.dispose();
        }
      });
      light.dispose();
    },
  };
}
