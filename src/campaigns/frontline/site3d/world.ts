/**
 * @file world - Loads a Campaign 6 site and everything around it: light, sky, ground, perimeter, plants
 * @description The equipment comes from Blender (src/private/art/scenes/c6-camp, packed by viewer/pack.mjs). Weather is a pair
 * of shared shader values (wet, snow), so a change of weather never reloads anything.
 */

import type { Vec3 } from '@app/site3d/interaction/projection';
import { getAssetUrl } from '@app/utils/asset-url';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { follow, type Moves } from './camp-places';
import { dress } from './dressing';
import { forest } from './forest';
import { type Hour, LOOKS } from './hour';
import type { SiteMode3d } from './site3d-map';
import { campPlan, FULL, groundMaterial, NOISE, postPlan, random, relief, type Sky, wander } from './terrain';

const DIR = '/assets/campaigns/frontline/site3d';
/** Compass angle of the sun in the sky picture, against the camp's own heading */
const SKY_SUN_DEG = 200 - 38;

export interface SceneLayout {
  heading: number;
  sun: { bearing: number; elevation: number };
  tent: { half: number; length: number };
  skylink: { at: number[] };
  vsat: { at: number[]; cases: number[] };
  generator: { at: number[] };
  walls: { north: number; west: number; east: number; south: number };
  truck?: { at: number[]; turn: number };
  network?: { at: number[] };
  battery?: { at: number[] };
  box?: { at: number[] };
  table?: { at: number[] };
  shelter?: { at: number[]; turn: number };
  marks: { lamps: number[][]; points: Record<string, number[]>; boxes: Record<string, number[][]>; cables: Record<string, number[][]> };
}

/** Blender axes (x, y away, z up) to three.js axes */
export const toWorld = (x: number, y: number, z = 0): THREE.Vector3 => new THREE.Vector3(x, z, -y);
export const worldVec = ([x, y, z]: ArrayLike<number> & Iterable<number>): Vec3 => [x, z, -y];

const rad = THREE.MathUtils.degToRad;

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
type Patch = { key: string; apply: (s: Shader) => void };

/** Dust, runs and splashed mud on top of the tiled textures */
function dirt({ runs = 0.12, tone = 0.1, mud = 0, height = 0.55 }): Patch {
  return {
    key: `dirt${runs},${tone},${mud},${height}`,
    apply: (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj=position; vObjN=normal;\n#ifdef USE_INSTANCING\nvObj.xz+=instanceMatrix[3].xz*3.7;\n#endif');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vObj; varying vec3 vObjN; ${NOISE}`)
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 an=abs(vObjN); vec2 gp=an.x>an.z?vObj.zy:vObj.xy; if(an.y>.7) gp=vObj.xz;
          float dirt=${tone.toFixed(3)}*(fbm(gp*1.7)-.48)*2.+${runs.toFixed(3)}*smoothstep(.46,.78,an.y>.7?.5:fbm(vec2(gp.x*11.,gp.y*.7)));
          diffuseColor.rgb*=mix(vec3(1.),vec3(.74,.69,.60),clamp(dirt*2.2,-.25,1.));
          float splash=${mud.toFixed(3)}*smoothstep(${height.toFixed(2)},.0,vObj.y+(fbm(gp*5.)-.5)*.5);
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.17,.135,.09),clamp(splash,0.,.85));`
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor+dirt*.9+splash*.5,.12,1.);');
    },
  };
}

/** Canvas seen from inside: sun and sky glow through it, with the shadow of the net and frame on the far side */
function glowing(sun: THREE.Vector3): Patch {
  return {
    key: 'glowing',
    apply: (s) => {
      s.vertexShader = s.vertexShader.replace(
        '#include <shadowmap_vertex>',
        `worldPosition.xyz+=vec3(${sun
          .toArray()
          .map((v) => (v * 0.03).toFixed(5))
          .join(',')});\n#include <shadowmap_vertex>`
      );
      s.fragmentShader = s.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHT_SHADOWS > 0
        { DirectionalLightShadow q=directionalLightShadows[0];
          float open=getShadow(directionalShadowMap[0],q.shadowMapSize,q.shadowIntensity,q.shadowBias,4.,vDirectionalShadowCoord[0]);
          float facing=max(0.,dot(-normal,directionalLights[0].direction));
          vec3 through=directionalLights[0].color*open*facing;
          reflectedLight.directDiffuse+=through*diffuseColor.rgb*vec3(1.,.95,.78)*.62*RECIPROCAL_PI; }
        #endif`
      );
    },
  };
}

/** Rain darkens and glosses what is outside; snow settles on whatever faces up. A stretched sheet catches it evenly. */
function weathered(sky: Sky, most: number, sheet = false): Patch {
  const settled = sheet ? 'smoothstep(.12,.50,wn.y)' : 'smoothstep(.52,.80,wn.y+wave*.10)';

  return {
    key: `weathered${most}${sheet}`,
    apply: (s) => {
      Object.assign(s.uniforms, { uWet: sky.wet, uSnow: sky.snow });
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWet,uSnow;').replace(
        '#include <lights_physical_fragment>',
        `{ vec3 wn=inverseTransformDirection(normal,viewMatrix); vec3 wp=(vec4(-vViewPosition,0.)*viewMatrix).xyz+cameraPosition;
          float grain=fract(sin(dot(floor(wp.xz*260.),vec2(12.9898,78.233)))*43758.5);
          float wave=sin(wp.x*21.+sin(wp.z*13.)*2.)*sin(wp.z*17.+sin(wp.x*9.)*2.);
          diffuseColor.rgb*=1.-.30*uWet; roughnessFactor=mix(roughnessFactor,max(.10,roughnessFactor*.45),uWet*(.45+.55*max(wn.y,0.)));
          float cover=uSnow*${most.toFixed(2)}*${settled};
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.80,.84,.90)*(.94+.06*grain),cover); roughnessFactor=mix(roughnessFactor,.92,cover); metalnessFactor*=1.-cover; }
        #include <lights_physical_fragment>`
      );
    },
  };
}

/** Sky and bounced light worked out in advance (light.py), for a clear and an overcast day */
function lit(sky: Sky, within: boolean): Patch {
  return {
    key: `lit${within}`,
    apply: (s) => {
      Object.assign(s.uniforms, { uDull: sky.dull, uGain: within ? { value: 1 } : sky.gain, uHour: within ? sky.inner : sky.tint });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 _light,_dull; uniform float uDull,uGain; uniform vec3 uHour; varying vec3 vBaked;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBaked=mix(_light.rgb*_light.rgb,_dull.rgb*_dull.rgb,uDull)*${FULL.toFixed(1)}*uGain*uHour;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBaked;').replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
        ${within ? '' : 'radiance*=clamp(dot(vBaked,vec3(.333))/max(dot(iblIrradiance,vec3(.333)),1e-3),.08,1.);'}
        iblIrradiance=vBaked${within ? '*1.1+vec3(.085,.08,.07)' : ''};`
      );
    },
  };
}

function patch(m: THREE.Material, patches: Patch[]): void {
  m.onBeforeCompile = (s) => {
    for (const p of patches) {
      p.apply(s);
    }
  };
  m.customProgramCacheKey = () => patches.map((p) => p.key).join('|');
}

/** Low parts of a wall see less of the sky */
const shaded: Patch = {
  key: 'shaded',
  apply: (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <lights_fragment_maps>',
      '#include <lights_fragment_maps>\n{ float up=mix(.42,.8,smoothstep(0.,1.6,vObj.y)); iblIrradiance*=up; radiance*=up*.6; }'
    );
  },
};

/** Mud carried in from the yard: from the door along the way to the table */
const trodden: Patch = {
  key: 'trodden',
  apply: (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      { vec2 d=vec2(-.9,-2.1),p=vObj.xz; float off=length(p-d*clamp(dot(p,d)/dot(d,d),0.,1.));
        float sole=smoothstep(.95,.1,off+(fbm(p*2.3)-.47)*1.4)*smoothstep(.36,.62,fbm(p*6.1+4.)+.16*exp(p.y*.9));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.20,.165,.12)*(.7+.6*vnoise(p*40.)),sole*.72); roughnessFactor=mix(roughnessFactor,.95,sole); }`
    );
  },
};

/** The scanned desert stones, in the gray of a gravel yard */
const grayed: Patch = {
  key: 'grayed',
  apply: (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <map_fragment>',
      '#include <map_fragment>\ndiffuseColor.rgb=mix(vec3(dot(diffuseColor.rgb,vec3(.34,.42,.24))),diffuseColor.rgb,.28)*vec3(1.02,1.,.95);'
    );
  },
};

/** What the hour does to the sky picture */
function air() {
  return { uHorizon: { value: new THREE.Color(1, 1, 1) }, uZenith: { value: new THREE.Color(1, 1, 1) }, uGray: { value: 0 }, uStars: { value: 0 } };
}

function backdrop(map: THREE.Texture, spin: number, gray: { value: number }, hour: ReturnType<typeof air>): THREE.Mesh {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(900, 48, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { map: { value: map }, spin: { value: spin }, gray, ...hour },
      vertexShader: 'varying vec3 d; void main(){ d=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }',
      fragmentShader: `varying vec3 d; uniform sampler2D map; uniform float spin,gray,uGray,uStars; uniform vec3 uHorizon,uZenith; ${NOISE}
        void main(){ vec3 n=normalize(d); float el=degrees(asin(clamp(n.y,-1.,1.)));
          vec2 uv=vec2((atan(n.z,n.x)-spin)/6.2831853+.5,(max(el,-13.9)+14.)/104.);
          vec3 c=pow(texture2D(map,uv).rgb,vec3(2.4))*6.;
          float cloud=.80+.30*fbm(n.xz/(n.y+.35)*2.2);
          vec3 o=mix(c,vec3(.60,.64,.68)*cloud*(.80+.35*max(n.y,0.)),gray*step(0.,el)+gray*.9*step(el,0.));
          o=mix(o,vec3(dot(o,vec3(.333))),uGray)*mix(uHorizon,uZenith,smoothstep(.05,.7,n.y));
          vec2 at=vec2(atan(n.z,n.x),n.y)*260.; float star=step(.992,hash1(floor(at)))*smoothstep(.45,.1,length(fract(at)-.5))*hash1(floor(at)+7.);
          gl_FragColor=vec4(o+vec3(.8,.85,1.)*star*uStars*(1.-gray)*smoothstep(.12,.3,n.y),1.); }`,
    })
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;

  return sky;
}

/** The packed meshes are quantized; the shaders and the overlay want plain meters, so bake each node's transform into its points */
function bake(mesh: THREE.Mesh): void {
  const g = mesh.geometry.clone();
  for (const name of ['position', 'normal', 'uv', '_light', '_dull']) {
    const a = g.getAttribute(name);
    if (!a) {
      continue;
    }
    const flat = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) {
      for (let k = 0; k < a.itemSize; k++) {
        flat[i * a.itemSize + k] = a.getComponent(i, k);
      }
    }
    g.setAttribute(name, new THREE.BufferAttribute(flat, a.itemSize));
  }
  g.applyMatrix4(mesh.matrixWorld);
  mesh.geometry = g;
}

export interface World {
  scene: THREE.Scene;
  /** The equipment, by Blender object name */
  items: Map<string, THREE.Group>;
  /** Cutouts and see-through sheets: contact shading would treat them as solid cards */
  skipOcclusion: THREE.Object3D[];
  sky: Sky;
  layout: SceneLayout;
  net: THREE.Material | null;
  setTime(seconds: number): void;
  setWeather(weather: 'clear' | 'wet' | 'snow'): void;
  /** The hour of the day; stays as set through changes of weather */
  setHour(hour: Hour): void;
  /** How far the eyes are open at least at this hour (0 outside by day, 1 in the tent) */
  eyes(): number;
  /** Look around inside the tent and light what is in there with it (after a change of weather or light) */
  relight(renderer: THREE.WebGLRenderer): void;
  /** The light in the tent, as it falls on things there */
  indoorLight(): THREE.Texture | null;
  dispose(): void;
}

const at = (p: THREE.Vector3, turn = 0, size = 1, tilt = 0): THREE.Matrix4 =>
  new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, turn, 0, 'YXZ')), new THREE.Vector3(size, size, size));

/** Puts a model that is already in world axes where the layout has it. `from` is the geometry as built, when this one was moved before. */
export function moveGeometry(g: THREE.BufferGeometry, moves: Moves, name: string, from = g): void {
  const way = follow(moves, name);
  if (!way && from === g) return;
  for (const [attribute, move] of [
    ['position', way?.point],
    ['normal', way?.direction],
  ] as const) {
    const [target, source] = [g.getAttribute(attribute), from.getAttribute(attribute)];
    if (!target || !source) continue;
    for (let i = 0; i < source.count; i++) {
      const at: Vec3 = [source.getX(i), source.getY(i), source.getZ(i)];
      target.setXYZ(i, ...(move ? move(at) : at));
    }
    target.needsUpdate = true;
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
}

export async function buildWorld(mode: SiteMode3d, layout: SceneLayout, renderer: THREE.WebGLRenderer, moves: Moves = new Map()): Promise<World> {
  const post = mode === 'post';
  const scene = new THREE.Scene();
  const url = (file: string): string => getAssetUrl(`${DIR}/${file}`);
  const images = new THREE.TextureLoader();
  const picture = async (file: string, color: boolean, repeat = true): Promise<THREE.Texture> => {
    const t = await images.loadAsync(url(file));
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
    }
    t.anisotropy = 12;

    return t;
  };
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [skyTex, env, light, dullLight, gravel, gravelNormal, dirtMap, dirtNormal, grass, grassNormal, kit, loose, ...firs] = await Promise.all([
    picture('sky.webp', false, false),
    new HDRLoader().loadAsync(url('env.hdr')),
    picture(post ? 'ground_light_post.webp' : 'ground_light.webp', false, false),
    picture(post ? 'ground_dull_post.webp' : 'ground_dull.webp', false, false),
    picture('gravel_color.webp', true),
    picture('gravel_normal.webp', false),
    picture('dirt_color.webp', true),
    picture('dirt_normal.webp', false),
    picture('grass_color.webp', true),
    picture('grass_normal.webp', false),
    loader.loadAsync(url(post ? 'post.glb' : 'camp.glb')),
    loader.loadAsync(url('debris.glb')),
    ...['fir_0', 'fir_1', 'fir_2', 'pine_0', 'pine_1', 'pine_2'].map((f) => picture(`${f}.webp`, true, false)),
  ]);

  // --- Light
  const azDeg = layout.sun.bearing - layout.heading;
  const [az, el] = [rad(azDeg), rad(layout.sun.elevation)];
  const sunDir = toWorld(Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el));
  const spin = rad(azDeg - SKY_SUN_DEG);
  const sky: Sky = {
    dull: { value: 0 },
    gain: { value: 1 },
    tint: { value: new THREE.Color(1, 1, 1) },
    inner: { value: new THREE.Color(1, 1, 1) },
    wet: { value: 0 },
    snow: { value: 0 },
  };
  const hourAir = air();
  const gray = { value: 0 };
  skyTex.wrapS = THREE.RepeatWrapping;
  skyTex.generateMipmaps = false;
  skyTex.minFilter = THREE.LinearFilter;
  scene.add(backdrop(skyTex, spin, gray, hourAir));
  env.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(env).texture;
  scene.environmentRotation.y = -spin;

  const clearSun = new THREE.Color(4.3, 3.75, 3.1);
  const sun = new THREE.DirectionalLight(clearSun, 1);
  sun.target.position.copy(toWorld(0.5, 1.5));
  sun.position.copy(sunDir).multiplyScalar(50).add(sun.target.position);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.min(8192, renderer.capabilities.maxTextureSize));
  Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 15, bottom: -15, near: 10, far: 90 });
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);

  // --- Ground
  const plan = post ? postPlan(layout) : campPlan(layout);
  const { north, west, east, south } = layout.walls;
  // Nothing loose under the kit: x, z, radius
  const keep: number[][] = [
    [layout.skylink.at[0], -layout.skylink.at[1], 0.75],
    [layout.vsat.at[0], -layout.vsat.at[1], post ? 0.7 : 0.6],
    [layout.vsat.cases[0], -layout.vsat.cases[1] - 0.35, 0.8],
  ];
  if (post) {
    const [tx, ty] = layout.truck?.at ?? [0, 0];
    const turn = rad(layout.truck?.turn ?? 0);
    for (const d of [0.2, 1.2, 2.2, 3.2, 4.2, 5.2]) keep.push([tx - Math.sin(turn) * d, -ty - Math.cos(turn) * d, 1.15]);
    for (const spot of [layout.network, layout.battery, layout.box]) if (spot) keep.push([spot.at[0], -spot.at[1], 0.6]);
    if (layout.table) keep.push([layout.table.at[0], -layout.table.at[1], 0.9]);
    if (layout.shelter) for (const d of [-1.3, 0, 1.3]) keep.push([layout.shelter.at[0] + d, -layout.shelter.at[1], 1.3]);
    keep.push([-1.02, -1.12, 0.5], [-5.86, -4.52, 0.6]);
  } else {
    for (const [x, z] of [
      [-1.75, 1.6],
      [-9.5, 4.95],
      [-8.75, 5.15],
    ])
      keep.push([x, z, 0.4]);
    // The other tents and the things in the yard (camp_gear.py)
    for (const [x, z, r] of [
      [-8.3, -4.9, 1.75],
      [-5.3, -8.9, 1.5],
      [9.2, -4.2, 1.7],
      [-6, -2.9, 0.8],
      [-4.55, -5.3, 0.6],
      [-4.4, -2.45, 0.7],
      [-6.6, -7.2, 0.9],
    ])
      keep.push([x, z, r]);
    const [tx, ty] = layout.truck?.at ?? [0, 0];
    const turn = rad(layout.truck?.turn ?? 0);
    if (layout.truck) for (const d of [0.2, 1.2, 2.2, 3.2, 4.2, 5.2]) keep.push([tx - Math.sin(turn) * d, -ty - Math.cos(turn) * d, 1.15]);
  }
  keep.push([layout.generator.at[0], -layout.generator.at[1], 0.5]);
  const flat = keep.map(([x, z, r]) => [x, z, r + 0.15]);
  for (const [x, y] of Object.values(layout.marks.points)) flat.push([x, -y, 0.25]);
  for (const path of Object.values(layout.marks.cables)) for (const [x, y] of path) flat.push([x, -y, 0.12]);
  if (!post) for (let y = 0; y < layout.tent.length + 0.1; y += 0.45) for (let x = -2.7; x <= 2.7; x += 0.45) flat.push([x, -y, 0.5]);
  const canvas = (x: number, z: number): number => Math.hypot(Math.max(0, Math.abs(x) - layout.tent.half), Math.max(0, z, -layout.tent.length - z));
  const wall = (x: number, z: number): number =>
    Math.min(x - west - 0.53, east - 0.53 - x, z + north - 0.53, z > -south && (x < 4.4 || x > 11.2) ? Math.abs(z + south - 1) - 0.53 : 9);
  const heaps = (x: number, z: number): number => {
    if (post) return 0;
    const door = Math.abs(x) < 1.35 && z > -1 ? 0 : 1;
    const skirt = 0.075 * door * Math.exp(-canvas(x, z) / 0.16) * (0.3 + 1.2 * wander(x * 1.7, z * 1.7));

    return skirt + 0.3 * Math.exp(-((Math.max(0, wall(x, z)) / 0.42) ** 2)) * Math.max(0, wander(x * 0.8 + 9, z * 0.8) * 1.7 - 0.45);
  };
  const land = relief(plan, flat, heaps);
  const ground = new THREE.Mesh(land.mesh, groundMaterial({ gravel, gravelNormal, dirt: dirtMap, dirtNormal, grass, grassNormal, light, dullLight }, plan, sky));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.renderOrder = -5;
  scene.add(ground);

  // --- The site itself. Parts marked "in" are lit by a probe inside the tent instead of the open sky.
  const skipOcclusion: THREE.Object3D[] = [];
  const inner = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const items = new Map<string, THREE.Group>();
  const parts = new Map<string, THREE.Object3D>();
  const wind = { value: 0 };
  let net: THREE.Material | null = null;
  kit.scene.updateMatrixWorld(true);

  const finish = (m: THREE.MeshStandardMaterial, within: boolean, baked = false): void => {
    if (m.userData.done) {
      return;
    }
    m.userData.done = true;
    m.shadowSide = THREE.DoubleSide;
    for (const map of [m.map, m.normalMap, m.roughnessMap]) {
      if (map) {
        map.anisotropy = 12;
      }
    }
    const n = m.name;
    const patches: Patch[] = [];
    if (n === 'CanvasIn') patches.push(glowing(sunDir));
    else if (n === 'Canvas' || n === 'CanvasLoose') patches.push(dirt({ runs: 0.18, tone: 0.16, mud: 0.7 }));
    else if (/PanelWhite|DishTan/u.test(n)) patches.push(dirt({ runs: 0.09, tone: 0.05 }));
    else if (n === 'Bastion') patches.push(dirt({ runs: 0.3, tone: 0.42, mud: 1.0, height: 0.7 }), shaded);
    else if (/Board|RubberMat/u.test(n)) patches.push(dirt({ runs: 0, tone: 0.3 }), ...(within ? [trodden] : []));
    else if (/OlivePlastic|Aluminum|TableTop|GreyPlastic|Charcoal|TanPaint/u.test(n)) patches.push(dirt({ runs: 0.05, tone: 0.13 }));
    else if (/Galvanized/u.test(n)) patches.push(dirt({ runs: 0.25, tone: 0.14, mud: 0.6 }));
    else if (/^(?:namaqualand|rock_moss)/u.test(n)) patches.push(grayed);
    else if (/TruckPaint|TireMud/u.test(n)) patches.push(dirt({ runs: 0.3, tone: 0.3, mud: 1.3, height: 0.95 }));
    if (baked) patches.push(lit(sky, within));
    if (!within && !/CanvasIn|Vinyl|Labels|Led|Screen|LightTube/u.test(n)) patches.push(weathered(sky, 0.94, n === 'CanvasLoose' || n === 'Canvas'));
    if (patches.length > 0) patch(m, patches);
    if (n === 'CanvasLoose') m.envMapIntensity = 0.65;
    if (n === 'Vinyl') Object.assign(m, { side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.6 });
    if (n === 'LaptopScreen') m.emissiveIntensity = post ? 0.75 : 0.3;
    if (n === 'PowerScreen') m.emissiveIntensity = post ? 1.4 : 0.6;
    if (n === 'Net') {
      Object.assign(m, { transparent: false, depthWrite: true, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, envMapIntensity: 0.8 });
      net = m;
    }
    if (n === 'Labels') Object.assign(m, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  };
  loose.scene.updateMatrixWorld(true);
  for (const o of [...loose.scene.children, ...kit.scene.children]) {
    const meshes: THREE.Mesh[] = [];
    o.traverse((c) => {
      if (c instanceof THREE.Mesh) meshes.push(c);
    });
    const group = new THREE.Group();
    group.name = o.name;
    for (const mesh of meshes) {
      bake(mesh);
      moveGeometry(mesh.geometry, moves, o.name);
      const plain = new THREE.Mesh(mesh.geometry, mesh.material as THREE.MeshStandardMaterial);
      group.add(plain);
    }
    if (o.name.startsWith('KIT_')) {
      if (parts.has(o.name.slice(4))) continue; // the scanned stones win over the simple ones
      parts.set(o.name.slice(4), group);
      continue;
    }
    const within = !post && o.userData.zone === 'in';
    group.userData.within = within;
    for (const c of group.children as Array<THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>) {
      if (within) {
        let copy = inner.get(c.material);
        if (!copy) {
          copy = c.material.clone();
          inner.set(c.material, copy);
        }
        c.material = copy;
      }
      finish(c.material, within, c.geometry.hasAttribute('_light'));
      c.castShadow = !/Vinyl|Labels/u.test(c.material.name);
      c.receiveShadow = true;
      if (/Vinyl|Net|Labels/u.test(c.material.name)) skipOcclusion.push(c);
    }
    items.set(o.name, group);
    scene.add(group);
  }

  // --- Copies: perimeter, stones, plants
  /** Small things, mostly hidden once it has snowed */
  const buried: THREE.InstancedMesh[] = [];
  const place = (
    name: string,
    spots: THREE.Matrix4[],
    { shadow = true, plant = false, within = false, tint }: { shadow?: boolean; plant?: boolean; within?: boolean; tint?: () => THREE.Color } = {}
  ): void => {
    const part = parts.get(name);
    if (!part || spots.length === 0) {
      return;
    }
    // Split by area, so what is behind the camera is not drawn
    const patches = new Map<string, THREE.Matrix4[]>();
    for (const m of spots) {
      const key = `${Math.floor(m.elements[12] / 7)},${Math.floor(m.elements[14] / 7)}`;
      patches.set(key, [...(patches.get(key) ?? []), m]);
    }
    for (const c of part.children as Array<THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>) {
      let mat = c.material;
      if (within) {
        mat = inner.get(c.material) ?? c.material.clone();
        inner.set(c.material, mat);
      }
      if (plant && !mat.userData.wind) {
        mat.userData.wind = true;
        mat.userData.done = true;
        Object.assign(mat, { transparent: false, depthWrite: true, alphaTest: 0.33, alphaToCoverage: true, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
        patch(mat, [
          weathered(sky, 0.6),
          {
            key: 'wind',
            apply: (s) => {
              s.uniforms.wind = wind;
              s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float wind;').replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                float ph=instanceMatrix[3].x*.6+instanceMatrix[3].z*.4; float bend=position.y*position.y*1.2;
                transformed.x+=bend*(sin(wind*1.7+ph)+.5*sin(wind*4.1+ph*3.)); transformed.z+=bend*.6*sin(wind*2.3+ph*1.7);`
              );
            },
          },
        ]);
      }
      finish(mat, within);
      for (const list of patches.values()) {
        const mesh = new THREE.InstancedMesh(c.geometry, mat, list.length);
        if (!within && /^(?:stone|leaf|bark|branch|offcut|tie)/u.test(name)) buried.push(mesh);
        list.forEach((m, i) => {
          mesh.setMatrixAt(i, m);
          if (tint) mesh.setColorAt(i, tint());
        });
        mesh.castShadow = shadow;
        mesh.receiveShadow = true;
        if (plant) skipOcclusion.push(mesh);
        scene.add(mesh);
      }
    }
  };

  const rnd = random(77);
  if (!post) {
    const units: THREE.Matrix4[][] = [[], [], []];
    const quarter = (): number => (Math.floor(rnd() * 4) * Math.PI) / 2;
    const unit = (x: number, y: number, z = 0): void => {
      const spot = toWorld(x + (rnd() - 0.5) * 0.04, y + (rnd() - 0.5) * 0.06, z);
      const m = at(spot, quarter() + (rnd() - 0.5) * 0.11, 1, (rnd() - 0.5) * 0.035);
      m.scale(new THREE.Vector3(0.98 + rnd() * 0.05, z > 0 ? 0.9 + rnd() * 0.14 : 1, 0.98 + rnd() * 0.05));
      units[Math.floor(rnd() * 3)].push(m);
    };
    for (let x = west; x <= east; x += 1.09) {
      unit(x, north);
      unit(x, north, 1.5);
      if (x < 4.4 || x > 11.2) unit(x, south - 1); // a gate in the south wall for the track
    }
    for (let y = south - 1 + 1.09; y < north - 0.5; y += 1.09) {
      unit(west, y);
      unit(east, y);
      if (y > south + 3) {
        unit(west, y, 1.5);
        unit(east, y, 1.5);
      }
    }
    units.forEach((u, k) => {
      place(`bastion${k}`, u, { tint: () => new THREE.Color(0.98 + rnd() * 0.08, 0.96 + rnd() * 0.05, 0.9 + rnd() * 0.1).multiplyScalar(0.68 + rnd() * 0.42) });
    });
  }

  dress({ post, layout, plan, parts, keep, height: land.height, canvas, wall: post ? () => 9 : wall, place });

  // --- Forest
  const trees = forest(firs, post, sunDir, plan).map((mesh) => {
    skipOcclusion.push(mesh);
    scene.add(mesh);

    return mesh.material as THREE.MeshBasicMaterial;
  });

  // --- Falling rain and snow, around the eye
  const shade = { value: new THREE.Color(1, 1, 1) };
  const falling = fall(sky, wind, shade, post ? null : layout.tent);
  scene.add(falling);
  skipOcclusion.push(falling);

  let probe: THREE.WebGLRenderTarget | undefined;
  const indoor = [...inner.values()];
  // The air in the tent is clear, whatever the weather
  for (const m of indoor) m.fog = false;

  // Always there (at zero density in clear weather), so that a change of weather needs no new shaders
  const fog = new THREE.FogExp2(new THREE.Color(0.56, 0.6, 0.64), 0);
  scene.fog = fog;

  // One warm lamp in the yard: by the tent door, or over the table of the post. Always there (dark by day), for the same reason
  const lamp = new THREE.PointLight(new THREE.Color(1, 0.62, 0.28), 0, 0, 2);
  lamp.position.copy(post ? toWorld(2.4, 0.4, 1.9) : toWorld(-1.3, -0.8, 2.1));
  scene.add(lamp);

  // Weather and hour both act on the sun, the sky, the trees and the haze, so they are applied together
  let weather: 'clear' | 'wet' | 'snow' = 'clear';
  let look = LOOKS.day;
  const apply = (): void => {
    const dull = weather === 'clear' ? 0 : 1;
    sky.wet.value = weather === 'wet' ? 1 : 0;
    sky.snow.value = weather === 'snow' ? 1 : 0;
    sky.dull.value = dull;
    sky.gain.value = weather === 'clear' ? 1 : weather === 'snow' ? 0.8 : 0.55;
    sky.tint.value.setRGB(...look.outdoors);
    sky.inner.value.setRGB(...look.indoors);
    gray.value = dull;
    hourAir.uHorizon.value.setRGB(...look.horizon);
    hourAir.uZenith.value.setRGB(...look.zenith);
    hourAir.uGray.value = look.gray;
    hourAir.uStars.value = look.stars;
    sun.color
      .copy(clearSun)
      .multiply(new THREE.Color(...look.sun))
      .multiplyScalar(1 - 0.88 * dull);
    // Lowers the sun without turning it
    const up = look.elevation === undefined ? el : rad(look.elevation);
    sun.position
      .copy(toWorld(Math.sin(az) * Math.cos(up), Math.cos(az) * Math.cos(up), Math.sin(up)))
      .multiplyScalar(50)
      .add(sun.target.position);
    scene.environmentIntensity = (weather === 'clear' ? 1 : weather === 'snow' ? 1.25 : 0.95) * look.sky;
    lamp.intensity = look.lamp;
    falling.visible = dull > 0;
    shade.value.setRGB(...look.trees).lerp(new THREE.Color(1, 1, 1), 0.12);
    for (const m of buried) m.count = Math.ceil(m.instanceMatrix.count * (weather === 'snow' ? 0.16 : 1));
    for (const m of trees) m.color.setRGB(...look.trees).multiplyScalar(weather === 'clear' ? 1 : weather === 'snow' ? 1.05 : 0.62);
    fog.density = dull ? 0.016 : 0.004;
    fog.color
      .setRGB(0.56, 0.6, 0.64)
      .lerp(new THREE.Color(0.62, 0.72, 0.86), 1 - dull)
      .multiply(new THREE.Color(...look.horizon));
  };

  return {
    scene,
    items,
    skipOcclusion,
    sky,
    layout,
    get net() {
      return net;
    },
    setTime(seconds) {
      wind.value = seconds;
    },
    setWeather(next) {
      weather = next;
      apply();
    },
    setHour(hour) {
      look = LOOKS[hour];
      apply();
    },
    eyes: () => look.eyes,
    indoorLight: () => probe?.texture ?? null,
    relight(gl) {
      if (indoor.length === 0) {
        return;
      }
      const shown = falling.visible;
      falling.visible = false;
      for (const m of indoor) m.envMapIntensity = 0;
      gl.shadowMap.needsUpdate = true;
      for (let bounce = 0; bounce < 2; bounce++) {
        const next = pmrem.fromScene(scene, 0.02, 0.05, 1000, { position: toWorld(-0.5, 2.9, 1.35) });
        for (const m of indoor) {
          if (!m.envMap) m.needsUpdate = true;
          m.envMap = next.texture;
          m.envMapIntensity = 1.7;
        }
        probe?.dispose();
        probe = next;
      }
      falling.visible = shown;
    },
    dispose() {
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
            m.dispose();
          }
        }
      });
      for (const t of [skyTex, env, light, dullLight, gravel, gravelNormal, dirtMap, dirtNormal, grass, grassNormal, ...firs]) t.dispose();
      sun.shadow.dispose();
      probe?.dispose();
      pmrem.dispose();
    },
  };
}

/** Rain streaks and snowflakes in a box that travels with the eye; none falls inside the tent */
function fall(sky: Sky, time: { value: number }, shade: { value: THREE.Color }, tent: { half: number; length: number } | null): THREE.LineSegments {
  const count = 2600;
  const rnd = random(5);
  const pos = new Float32Array(count * 6);
  const end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const p = [rnd(), rnd(), rnd()];
    pos.set([...p, ...p], i * 6);
    end[i * 2 + 1] = 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('end', new THREE.BufferAttribute(end, 1));
  const lines = new THREE.LineSegments(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time, shade, uWet: sky.wet, uSnow: sky.snow },
      vertexShader: `attribute float end; uniform float time,uSnow; varying float fade; varying vec3 w;
        void main(){ vec3 box=vec3(14.,7.,14.); float fast=mix(8.,1.1,uSnow);
          vec3 p=position*box; p.y-=time*fast*(.85+.3*fract(position.x*37.));
          p.x+=uSnow*.5*sin(time*.9+position.z*40.); p.z+=uSnow*.4*cos(time*.7+position.x*40.);
          p=mod(p-cameraPosition,box)-box*.5+cameraPosition;
          p+=mix(vec3(.02,.24,0.),vec3(.012,.012,0.),uSnow)*end; w=p;
          vec4 v=viewMatrix*vec4(p,1.); fade=smoothstep(.5,1.6,-v.z)*(1.-smoothstep(4.5,7.,-v.z)); gl_Position=projectionMatrix*v; }`,
      fragmentShader: `uniform float uSnow; uniform vec3 shade; varying float fade; varying vec3 w;
        void main(){ ${tent ? `if(abs(w.x)<${tent.half.toFixed(2)}&&w.z<.05&&w.z>-${tent.length.toFixed(2)}) discard;` : ''}
          gl_FragColor=vec4(mix(vec3(.72,.76,.80),vec3(1.05),uSnow)*shade,fade*mix(.22,.85,uSnow)); }`,
    })
  );
  lines.frustumCulled = false;
  lines.visible = false;

  return lines;
}
