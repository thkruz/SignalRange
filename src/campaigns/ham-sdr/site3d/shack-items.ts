/**
 * @file shack-items - The loose things in the radio shack, placed by its layout
 * @description Furniture that stays where it is comes from the station rooms' set, the antenna plate from the shack's own
 * files, and the radio kit from the equipment models. A model that is not there is left out and named.
 */

import * as THREE from 'three';
import { createMaterials, type Materials, printMaterial, type RoomUniforms, screenMaterial } from '../../../cctv/indoor/materials';
import { loadPicture } from '../../../cctv/indoor/prepare';
import { loadModel } from '../../../cctv/scene/load-model';
import { partTransform } from '../../../site3d/layout/transform';
import { shackCatalog, shackLayout } from './shack-layout';
import { isMesh, openModel, openWallPlate, SHACK_ASSETS } from './shack-room';

const STATION_ASSETS = '/cctv/vermont/indoor/';
/** Where the models of each kit are */
const KITS: readonly (readonly [RegExp, string])[] = [
  [/^sdr-/u, '/cctv/ham/sdr/'],
  [/^yard-/u, '/cctv/ham/yard/'],
  [
    /^(?:ham|cal)-|^(?:ant-analyzer|hf-radio|ht-antenna|ht-dmr|ht-fm|packet-interface|portable-mast|practice-board|wire-dipole|mm-multimeter|mob-radio|mob-mic|swr-meter|psu-clean|psu-noisy|psu-charger|dummy-load-100w|battery|duplexer|vertical-outdoor|yagi-df|yagi-sat)$/u,
    '/cctv/ham/bench/',
  ],
];
const kitOf = (model: string): string | null => KITS.find(([names]) => names.test(model))?.[1] ?? null;
const RELIEFS = ['powder', 'brushed', 'cast', 'plastic', 'plated'].flatMap((n) => [`${n}_normal`, `${n}_rough`]);
const FROM_STATION: ReadonlySet<string> = new Set(['laptop', 'office-chair']);
/** Models whose lettering is a picture of its own */
const PRINTED: ReadonlySet<string> = new Set([
  'laptop',
  'sdr-attenuator',
  'sdr-dongle',
  'sdr-terminator',
  'sdr-transceiver',
  'sdr-usb-hub',
  'ant-analyzer',
  'mm-multimeter',
  'ht-dmr',
  'ht-fm',
  'practice-board',
  'mob-radio',
  'mob-mic',
  'swr-meter',
  'psu-clean',
  'psu-noisy',
  'psu-charger',
  'dummy-load-100w',
  'battery',
  'duplexer',
  'packet-interface',
  'yagi-df',
  'ham-dipole-050',
  'ham-dipole-080',
  'cal-open',
  'cal-short',
  'cal-load',
  'hf-radio',
  'portable-mast',
  'vertical-outdoor',
  'wire-dipole',
  'yagi-sat',
]);

/** The station rooms add the daylight of their own window; here a lamp of the scene does that */
const NO_DAYLIGHT = { daylight: { value: new THREE.Vector3() }, lamps: { value: 1 } } satisfies RoomUniforms;

export interface ShackItems {
  readonly group: THREE.Group;
  /** By part key of the layout */
  readonly parts: ReadonlyMap<string, THREE.Object3D>;
  /** Part keys whose model could not be loaded */
  readonly missing: readonly string[];
}

function drawScreen(): THREE.Texture {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 640 });
  const c = canvas.getContext('2d') as CanvasRenderingContext2D;
  const shade = c.createLinearGradient(0, 0, 0, 640);
  shade.addColorStop(0, '#23333d');
  shade.addColorStop(1, '#10181d');
  c.fillStyle = shade;
  c.fillRect(0, 0, 1024, 640);
  c.fillStyle = 'rgb(255 255 255 / 85%)';
  c.font = '300 120px "Segoe UI", sans-serif';
  c.textAlign = 'center';
  c.fillText('10:08', 512, 300);

  return Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.SRGBColorSpace, flipY: false });
}

/** The display of the HF radio while nobody looks at it closely: its close-up has the real one */
function drawDial(): THREE.Texture {
  const canvas = Object.assign(document.createElement('canvas'), { width: 480, height: 270 });
  const c = canvas.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = '#0c1318';
  c.fillRect(0, 0, 480, 270);
  c.fillStyle = '#f2a33a';
  c.fillRect(0, 168, 480, 3);
  for (let i = 0; i < 96; i++) {
    const h = 14 + 10 * Math.sin(i * 1.7) + 8 * Math.sin(i * 0.61) + (i > 44 && i < 52 ? 46 : 0);
    c.fillStyle = i > 44 && i < 52 ? '#ffd48a' : '#4f8f9f';
    c.fillRect(i * 5, 262 - h, 3, h);
  }
  c.fillStyle = '#ffe2b0';
  c.font = '600 84px "Segoe UI", sans-serif';
  c.textAlign = 'center';
  c.fillText('10 m', 240, 118);

  return Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.SRGBColorSpace, flipY: false });
}

class Wardrobe {
  constructor(private readonly library_: Materials) {}

  dress(model: THREE.Object3D, print: THREE.Texture | null, screen = drawScreen): THREE.Object3D {
    model.traverse((o) => {
      if (!isMesh(o)) return;
      o.castShadow = o.receiveShadow = true;
      o.userData.surface = (o.material as THREE.Material).name;
      const { name } = o.material as THREE.Material;
      if (name === 'Print') {
        o.castShadow = false;
        if (print) o.material = printMaterial(print, NO_DAYLIGHT);
        else o.visible = false;
      } else if (name === 'Screen') o.material = screenMaterial(screen());
      else if (name === 'Blue') o.material = this.library_.PanelBlue ?? o.material;
      else o.material = this.library_[name] ?? o.material;
    });

    return model;
  }
}

async function station(model: string, wardrobe: Wardrobe): Promise<THREE.Object3D> {
  if (FROM_STATION.has(model)) {
    const print = PRINTED.has(model) ? await loadPicture(`${STATION_ASSETS}prints/${model}.webp`) : null;

    return wardrobe.dress(await loadModel(`${STATION_ASSETS}models/${model}.glb`), print);
  }

  return plain(await loadModel(`${STATION_ASSETS}props/${model}.glb`));
}

/** Furniture keeps the materials of its file */
function plain(prop: THREE.Object3D): THREE.Object3D {
  prop.traverse((o) => {
    if (!isMesh(o)) return;
    o.castShadow = o.receiveShadow = true;
    const m = o.material as THREE.MeshStandardMaterial;
    if (m.transparent && !/glass/iu.test(m.name)) Object.assign(m, { transparent: false, alphaTest: 0.45, side: THREE.DoubleSide }); // leaves
  });

  return prop;
}

async function radio(assets: string, model: string, wardrobe: Wardrobe): Promise<THREE.Object3D> {
  if (assets.endsWith('/yard/')) return plain(await openModel(`${assets}${model}.glb`));
  const [found, print] = await Promise.all([openModel(`${assets}${model}.glb`), PRINTED.has(model) ? loadPicture(`${assets}${model}-print.webp`) : null]);

  return wardrobe.dress(found, print, model === 'hf-radio' ? drawDial : undefined);
}

/** A receiver whose plug points away from the player would be read upside down, so its print is turned on its face */
function turnPrint(model: THREE.Object3D): void {
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!isMesh(o) || o.userData.surface !== 'Print') return;
    const middle = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
    const turn = new THREE.Matrix4()
      .makeTranslation(middle)
      .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
      .multiply(new THREE.Matrix4().makeTranslation(middle.clone().negate()));
    const parent = o.parent?.matrixWorld ?? new THREE.Matrix4();
    o.applyMatrix4(parent.clone().invert().multiply(turn).multiply(parent));
  });
}

/** Opens one model of the layout's kit, dressed; each is fetched once */
export type ShackModels = (model: string) => Promise<THREE.Object3D>;

export async function shackModels(anisotropy = 8): Promise<ShackModels> {
  const wardrobe = new Wardrobe(await createMaterials(STATION_ASSETS, RELIEFS, [], NO_DAYLIGHT, anisotropy));
  const models = new Map<string, Promise<THREE.Object3D>>();
  const open = (model: string): Promise<THREE.Object3D> => {
    let found = models.get(model);
    if (!found) {
      const kit = kitOf(model);
      if (model === 'shack-wall-plate') found = openWallPlate(SHACK_ASSETS, anisotropy);
      else found = kit ? radio(kit, model, wardrobe) : station(model, wardrobe);
      if (model === 'sdr-dongle')
        found = found.then((made) => {
          turnPrint(made);

          return made;
        });
      models.set(model, found);
    }

    return found;
  };

  return open;
}

/** Loads everything in the layout that is not baked. `skip`: part keys to leave to the caller. */
export async function openShackItems(open: ShackModels, skip: ReadonlySet<string> = new Set(), layout = shackLayout, catalog = shackCatalog): Promise<ShackItems> {
  const group = new THREE.Group();
  const parts = new Map<string, THREE.Object3D>();
  const missing: string[] = [];
  await Promise.all(
    layout.items.map(async (item) => {
      if (item.baked || skip.has(item.part)) return;
      const place = partTransform(layout, catalog, item.part);
      const model = await open(item.model).catch(() => null);
      if (!model || place.ok === false) {
        missing.push(item.part);

        return;
      }
      const thing = new THREE.Group();
      thing.name = item.part;
      thing.add(model.clone(true));
      const [x, y, z] = place.turn;
      thing.matrix.set(...x, place.at[0], ...y, place.at[1], ...z, place.at[2], 0, 0, 0, 1);
      thing.matrix.decompose(thing.position, thing.quaternion, thing.scale);
      group.add(thing);
      parts.set(item.part, thing);
    })
  );

  return { group, parts, missing };
}
