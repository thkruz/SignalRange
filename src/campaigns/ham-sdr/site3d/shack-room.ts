/**
 * @file shack-room - The baked radio shack and its yard, for any three.js scene
 * @description Everything here is lit already: light maps from src/private/art/shack, for one sunny afternoon. Things that
 * can be moved are not in it; `shack-items` loads those. Coordinates are those of shack.layout.json.
 */

import { indexEach } from '@app/graphics/index-each';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadPicture } from '../../../cctv/indoor/prepare';

export const SHACK_ASSETS = '/cctv/ham/shack/';

interface Surface {
  map?: string;
  bumpMap?: string;
  color: [number, number, number];
  rough: number;
  metal?: number;
  bump?: number;
  tile?: number;
  glass?: boolean;
  double?: boolean;
}

interface RoomFile {
  materials: Record<string, Surface>;
  light: Record<'room' | 'yard' | 'ground', { white: number }>;
}

/** The eye gets used to the light on either side of the window, so each side has its own exposure */
const EXPOSURE = { room: 7.2, yard: 0.95, ground: 1.05 } as const;
/** Corners of the lawn picture: x from, x to, z from, z to. The same numbers are in build_shack.py. */
const LAWN = [-15, 13, -15, -1.42] as const;
/** Toward the sun of build_shack.py */
const SUN = 'vec3(-.498, .618, .608)';
const GRADE = -0.15;
const HAZE = '#b7cbdc';

export interface ShackRoom {
  readonly group: THREE.Group;
  /** The parts of the layout that are in the baked shell, by part key: bench, shelves, tray, mast */
  readonly parts: ReadonlyMap<string, THREE.Object3D>;
  /** Not for contact shading: glass, trees and grass */
  readonly overlays: readonly THREE.Object3D[];
  dispose(): void;
}

export const isMesh = (o: THREE.Object3D): o is THREE.Mesh => (o as THREE.Mesh).isMesh === true;

export async function openModel(url: string): Promise<THREE.Group> {
  return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url)).scene;
}

/** Light comes from the picture alone, stored as a square root. Reflections stay, and fade where no light gets to. */
function baked(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
vec3 baked = texture2D(lightMap, vLightMapUv).rgb;
baked *= baked * lightMapIntensity;
baked /= 1. + baked * .3;
reflectedLight.directDiffuse = vec3(0.);
reflectedLight.directSpecular = vec3(0.);
reflectedLight.indirectDiffuse = baked * material.diffuseContribution;
reflectedLight.indirectSpecular *= smoothstep(0., .4, dot(baked, vec3(.333)));`
    );
  };
  material.customProgramCacheKey = () => 'shack-baked';
}

/** The mast is too thin for a picture of its light and nothing shades it: the same sun and sky, worked out on the spot */
function sunlit(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const m = material.clone();
  Object.assign(m, { lightMap: null });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
reflectedLight.directDiffuse = vec3(0.);
reflectedLight.directSpecular = vec3(0.);
vec3 sun = (viewMatrix * vec4(${SUN}, 0.)).xyz;
reflectedLight.indirectDiffuse = (vec3(.33, .36, .4) + vec3(1.65, 1.6, 1.5) * max(dot(normal, sun), 0.)) * float(${EXPOSURE.yard}) * material.diffuseContribution;`
    );
  };
  m.customProgramCacheKey = () => 'shack-sunlit';

  return m;
}

class Surfaces {
  private readonly pictures_ = new Map<string, Promise<THREE.Texture>>();

  constructor(
    private readonly base_: string,
    private readonly file_: RoomFile,
    private readonly anisotropy_: number
  ) {}

  picture(name: string, isColor = false): Promise<THREE.Texture> {
    let found = this.pictures_.get(name);
    if (!found) {
      found = loadPicture(`${this.base_}${name}.webp`).then((t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = this.anisotropy_;
        if (isColor) t.colorSpace = THREE.SRGBColorSpace;

        return t;
      });
      this.pictures_.set(name, found);
    }

    return found;
  }

  async light(name: keyof typeof EXPOSURE): Promise<{ map: THREE.Texture; intensity: number }> {
    const map = await this.picture(`${name}-light`);
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    map.channel = 1;

    return { map, intensity: this.file_.light[name].white * EXPOSURE[name] };
  }

  async material(name: string, light?: { map: THREE.Texture; intensity: number }): Promise<THREE.MeshStandardMaterial> {
    const s = this.file_.materials[name];
    if (!s) throw new Error(`no surface is called ${name}`);
    const m = new THREE.MeshStandardMaterial({ name, roughness: s.rough, metalness: s.metal ?? 0 });
    m.color.setRGB(...s.color);
    if (s.double) m.side = THREE.DoubleSide;
    if (s.map) m.map = await this.picture(`textures/${s.map}`, true);
    const relief = s.bumpMap ?? (s.tile ? s.map : undefined);
    if (relief && s.bump) {
      const [normal, rough] = await Promise.all([this.picture(`textures/${relief}-normal`), this.picture(`textures/${relief}-rough`)]);
      m.normalMap = normal;
      m.normalScale.setScalar(s.bump);
      if (!s.bumpMap) m.roughnessMap = rough;
    }
    if (light) {
      m.lightMap = light.map;
      m.lightMapIntensity = light.intensity;
      baked(m);
    }

    return m;
  }

  async dress(model: THREE.Object3D, light?: { map: THREE.Texture; intensity: number }): Promise<void> {
    const made = new Map<string, Promise<THREE.MeshStandardMaterial>>();
    const meshes: THREE.Mesh[] = [];
    model.traverse((o) => isMesh(o) && meshes.push(o));
    await Promise.all(
      meshes.map(async (o) => {
        const { name } = o.material as THREE.Material;
        if (!made.has(name)) made.set(name, this.material(name, light));
        o.material = await (made.get(name) as Promise<THREE.MeshStandardMaterial>);
      })
    );
  }
}

/** The antenna plate comes with the room but is a loose part, so that its sockets can be used */
export async function openWallPlate(base = SHACK_ASSETS, anisotropy = 8): Promise<THREE.Group> {
  const file = (await (await fetch(`${base}room.json`)).json()) as RoomFile;
  const plate = await openModel(`${base}wall-plate.glb`);
  await new Surfaces(base, file, anisotropy).dress(plate);

  return plate;
}

export async function openShackRoom(base = SHACK_ASSETS, anisotropy = 8): Promise<ShackRoom> {
  const response = await fetch(`${base}room.json`);
  if (!response.ok) throw new Error(`the plan of the shack is missing (${response.status})`);
  const surfaces = new Surfaces(base, (await response.json()) as RoomFile, anisotropy);
  const [room, yard, ground] = await Promise.all(
    (['room', 'yard', 'ground'] as const).map(async (name) => {
      const [model, light] = await Promise.all([openModel(`${base}shack-${name}.glb`), surfaces.light(name)]);
      await surfaces.dress(model, light);

      return model;
    })
  );
  yard.getObjectByName('mast')?.traverse((o) => {
    if (isMesh(o) && (o.material as THREE.Material).name !== 'Concrete') o.material = sunlit(o.material as THREE.MeshStandardMaterial);
  });
  const group = new THREE.Group();
  const lawn = await surfaces.light('ground');
  const overlays = [glass(), sky(await surfaces.picture('textures/sky', true)), grass(lawn.map, lawn.intensity), ...(await trees((n) => surfaces.picture(`textures/${n}`, true)))];
  group.add(room, yard, ground, ...overlays);
  const parts = new Map<string, THREE.Object3D>();
  for (const o of [...room.children, ...yard.children]) if (!o.name.startsWith('shack-')) parts.set(o.name, o);

  return {
    group,
    parts,
    overlays,
    dispose: () => {
      group.traverse((o) => {
        const { geometry, material } = o as Partial<THREE.Mesh>;
        geometry?.dispose();
        for (const m of [material ?? []].flat()) {
          for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
          m.dispose();
        }
      });
      lawn.map.dispose();
    },
  };
}

/** Two panes that only reflect */
function glass(): THREE.Object3D {
  const material = new THREE.MeshStandardMaterial({ name: 'Glass', color: '#000000', roughness: 0.04, transparent: true, opacity: 0.1, depthWrite: false });
  const both = new THREE.Group();
  const pane = (w: number, h: number, at: [number, number, number], turn = 0): void => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    mesh.position.set(...at);
    mesh.rotation.y = turn;
    both.add(mesh);
  };
  pane(1.26, 0.86, [0.1, 1.49, -1.366]);
  pane(0.52, 0.54, [-1.67, 1.51, 0.58], Math.PI / 2);

  return both;
}

/** The sky all around */
export function sky(picture: THREE.Texture): THREE.Object3D {
  picture.wrapT = THREE.ClampToEdgeWrapping;
  // The scan goes from straight up to a little below the horizon
  const down = (1100 / 2048) * Math.PI;
  const material = new THREE.MeshBasicMaterial({ map: picture, color: new THREE.Color(1.3, 1.3, 1.3), side: THREE.BackSide, fog: false, depthWrite: false });
  const geometry = new THREE.SphereGeometry(120, 48, 24, 0, Math.PI * 2, 0, down);
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); // the picture is stored top row first
  const dome = new THREE.Mesh(geometry, material);
  dome.rotation.y = THREE.MathUtils.degToRad(180);
  dome.renderOrder = -1;

  return dome;
}

/** Pictures of trees, each with the foot of its trunk as a part of its width */
const TREES = [
  { name: 'tree_0', foot: 0.41, size: 4.65 },
  { name: 'tree_1', foot: 0.418, size: 5.09 },
  { name: 'tree_2', foot: 0.65, size: 5.0 },
  { name: 'fir_0', foot: 0.5, size: 5 },
  { name: 'fir_1', foot: 0.5, size: 5 },
  { name: 'fir_2', foot: 0.5, size: 5 },
] as const;
/** Which picture, x, z, scale, and turned the other way round */
export type PlantedTree = readonly [number, number, number, number, boolean?];
const PLANTED: readonly PlantedTree[] = [
  [0, 5.4, -10.4, 1],
  [1, -1.6, -17, 1.35],
  [2, 3.6, -19, 1.55, true],
  [1, 9.8, -16.5, 1.4, true],
  [2, -12.5, -19, 1.7],
  [0, 14.5, -21, 1.8, true],
  [3, -4.6, -26, 2.1],
  [4, -0.2, -28, 2.5],
  [5, 2.4, -29, 2.2],
  [3, 6.6, -27, 2.4],
  [4, 9.4, -30, 2.8],
  [5, 12.6, -28, 2.3],
  [3, 16.5, -30, 2.7],
  [4, 20.5, -28, 2.6],
  [5, -8.6, -29, 2.9],
  [3, -13.5, -28, 2.6],
  [4, -17.5, -30, 2.8],
  [5, -22, -29, 2.7],
];

export async function trees(
  picture: (name: string) => Promise<THREE.Texture>,
  planted = PLANTED,
  ground = GRADE - 0.03,
  eye: readonly [number, number] = [0.5, -2]
): Promise<THREE.Mesh[]> {
  const materials = await Promise.all(
    TREES.map(async ({ name }) => {
      const material = new THREE.MeshBasicMaterial({ map: await picture(name), alphaTest: 0.35, alphaToCoverage: true, side: THREE.DoubleSide });
      material.color.setScalar(name.startsWith('tree') ? 2.1 : 1.15);

      return material;
    })
  );

  return planted.map(([kind, x, z, scale, isTurned]) => {
    const { foot, size } = TREES[kind];
    const [w, h] = [kind > 2 ? size * 0.625 : size, size];
    const geometry = new THREE.PlaneGeometry(w, h).translate(w * (0.5 - foot), h / 2, 0);
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    const card = new THREE.Mesh(geometry, materials[kind]);
    card.position.set(x, ground, z);
    card.scale.set(isTurned ? -scale : scale, scale, 1);
    card.rotation.y = Math.atan2(eye[0] - x, eye[1] - z);

    return card;
  });
}

/** Where no grass grows: x from, x to, z from, z to */
const BARE = [
  [-10.7, -3.3, -15, -9.5],
  [-9.95, -8.25, -9.6, -8.5],
  [1.2, 1.8, -6.8, -6.2],
  [-2, 2, -1.8, 0],
  [0.7, 1.55, -5.75, -1.9],
] as const;
const TUFTS = 15000;

/** Tufts of mown grass. They take their light from the picture of the lawn at their foot. */
function grass(light: THREE.Texture, intensity: number): THREE.Object3D {
  let seed = 9;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;

    return seed / 2147483647;
  };
  const position: number[] = [];
  const along: number[] = [];
  for (let i = 0; i < 9; i++) {
    const a = random() * Math.PI * 2;
    const [x, z, h, w, lean] = [(random() - 0.5) * 0.11, (random() - 0.5) * 0.11, 0.035 + random() * 0.045, 0.0022 + random() * 0.0014, 0.012 + random() * 0.03];
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    const at = (side: number, t: number): number[] => [x - cz * w * side * (1 - t * 0.8) + cx * lean * t * t, h * t, z + cx * w * side * (1 - t * 0.8) + cz * lean * t * t];
    for (const [s0, t0, s1, t1, s2, t2] of [
      [-1, 0, 1, 0, 1, 0.55],
      [-1, 0, 1, 0.55, -1, 0.55],
      [-1, 0.55, 1, 0.55, 0, 1],
    ]) {
      position.push(...at(s0, t0), ...at(s1, t1), ...at(s2, t2));
      along.push(t0, t1, t2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { light: { value: light }, intensity: { value: intensity }, lawn: { value: new THREE.Vector4(...LAWN) } },
    vertexShader: /* glsl */ `
      attribute float along; varying vec3 tone;
      uniform sampler2D light; uniform float intensity; uniform vec4 lawn;
      void main(){
        vec4 at=modelMatrix*instanceMatrix*vec4(position,1.);
        vec4 foot=modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
        vec2 uv=vec2((foot.x-lawn.x)/(lawn.y-lawn.x),1.-(lawn.w-foot.z)/(lawn.w-lawn.z));
        vec3 lit=texture2D(light,uv).rgb; lit*=lit*intensity;
        float mixed=fract(sin(dot(foot.xz,vec2(12.98,78.23)))*43758.5);
        tone=mix(vec3(.032,.050,.016),mix(vec3(.16,.235,.075),vec3(.25,.28,.12),mixed*mixed),along)*lit;
        gl_Position=projectionMatrix*viewMatrix*at;
      }`,
    fragmentShader: 'varying vec3 tone; void main(){ gl_FragColor=vec4(tone,1.); }',
  });
  const tufts = new THREE.InstancedMesh(indexEach(geometry), material, TUFTS);
  const m = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < TUFTS; ) {
    // More of them where the player can walk up to them
    const isNear = i < TUFTS * 0.45;
    const x = isNear ? -1.4 + random() * 5.4 : -12 + random() * 21.2;
    const z = isNear ? -8.6 + random() * 4.4 : -12.4 + random() * 10.6;
    if (BARE.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1)) continue;
    const s = 0.75 + random() * 0.7;
    tufts.setMatrixAt(i++, m.compose(new THREE.Vector3(x, GRADE - 0.012, z), turn.setFromAxisAngle(up, random() * 6.28), new THREE.Vector3(s, s, s)));
  }
  tufts.frustumCulled = false;

  return tufts;
}

/** The far trees fade into the air a little */
export const shackAir = (): THREE.Fog => new THREE.Fog(HAZE, 13, 95);
