/** @file ham-editor - The radio bench and its yard in the level editor (src/site3d/editor/scenes) */
import { drawnAs } from '@app/ham/ui/bench3d/bench-models';
import type { SceneSite, SceneStage } from '@app/site3d/editor/scenes/scene-site';
import type { PartKey, PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { Group, MathUtils, NeutralToneMapping, type Object3D, PCFShadowMap, PerspectiveCamera, Scene, type Texture, WebGLRenderer } from 'three';
import { benchViews } from './bench-views';
import equipment from './equipment-parts.json';
import { shackModels } from './shack-items';
import { shackCatalog, shackFile, shackLayout } from './shack-layout';
import { furnishShack } from './shack-scene';
import { POST, RAISED_MAST, YARD_COMPANIONS, yardCatalog, yardFile, yardLayout } from './yard-place';
import { foldingTable, furnishYard, raiseMast, WIRE_END, yardPost, yardWood } from './yard-scene';

function rendererOf(canvas: HTMLCanvasElement): WebGLRenderer {
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = NeutralToneMapping;
  renderer.setPixelRatio(1);

  return renderer;
}
const cameraOf = (): PerspectiveCamera => new PerspectiveCamera(54, 1, 0.02, 200);
const all = (layout: SiteLayout): Set<PartKey> => new Set(layout.items.map((i) => i.part));

/** A piece of a mission as its bench draws it */
function standing(made: Object3D, model: string): Object3D {
  const { tilt, lift } = drawnAs(model);
  if (!tilt && !lift) return made;
  made.position.y += lift;
  made.rotation.x = MathUtils.degToRad(tilt);

  return new Group().add(made);
}

/** The catalog of the layout file: a mission's own catalog has no entry for the equipment, which the bench measures itself */
const withEquipment = (own: PartsCatalog): PartsCatalog => ({ ...own, ...(equipment as unknown as PartsCatalog) });
const fileCatalogs = { shack: withEquipment(shackCatalog), yard: withEquipment(yardCatalog) };

async function openShack(canvas: HTMLCanvasElement): Promise<SceneStage> {
  const renderer = rendererOf(canvas);
  const scene = new Scene();
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const open = await shackModels(anisotropy);
  const shack = await furnishShack(scene, open, anisotropy, all(shackLayout));
  shack.takeReflections(renderer);

  return { renderer, scene, camera: cameraOf(), make: async (_, model) => standing((await open(model)).clone(true), model), dispose: () => shack.dispose() };
}

function postOfWire(wood: Texture, part: PartKey): Object3D {
  const [x, y] = yardFile.items.find((i) => i.part === part)?.at ?? [0, 0, 0];
  const toward = -Math.sign(x);

  return yardPost(wood, yardCatalog['yard-post'].size, toward, [WIRE_END * -toward - x, 0.025 - y, 0]);
}

async function openYard(canvas: HTMLCanvasElement): Promise<SceneStage> {
  const renderer = rendererOf(canvas);
  const scene = new Scene();
  const yard = await furnishYard(scene, renderer, new Set(), { ...yardLayout, items: [] });
  const wood = await yardWood();
  const make = async (part: PartKey, model: string): Promise<Object3D> => {
    if (model === 'yard-table') return foldingTable(yardCatalog[model].size);
    // The posts belong to the wire, so what hangs from them is always at the same place
    if (part.startsWith(POST)) return postOfWire(wood, part);
    const found = await yard.model(model);
    if (!found) throw new Error(`the model ${model} did not load`);
    const made = found.clone(true);
    if (part === RAISED_MAST) raiseMast(made);

    return standing(made, model);
  };

  return { renderer, scene, camera: cameraOf(), make, dispose: () => yard.dispose() };
}

const CAMPAIGN = 'ham-sdr';
const looseModels = (layout: SiteLayout, fixed: ReadonlySet<PartKey>): Set<string> => new Set(layout.items.filter((i) => !fixed.has(i.part)).map((i) => i.model));
const inPicture = new Set(shackLayout.items.filter((i) => i.baked).map((i) => i.part));

export const shackSite: SceneSite = {
  station: shackLayout.station,
  name: 'Radio bench',
  layout: shackFile,
  catalog: fileCatalogs.shack,
  campaign: CAMPAIGN,
  // The light of the room is a picture, and these are in it
  fixed: inPicture,
  needed: ['laptop', 'sdr-dongle', 'sdr-transceiver', 'wall-plate', 'antenna-tripod', 'dipole-base', 'whip-long.L', 'whip-long.R'],
  models: looseModels(shackLayout, inPicture),
  views: () => benchViews('shack', shackFile),
  open: openShack,
};

export const yardSite: SceneSite = {
  station: yardLayout.station,
  name: 'Radio yard',
  layout: yardFile,
  catalog: fileCatalogs.yard,
  campaign: CAMPAIGN,
  fixed: new Set(),
  // The wire hangs from left to right between its posts
  straight: new Set(['bench', 'equipment-wire-dipole', 'wire-post-1', 'wire-post-2']),
  needed: ['bench', 'laptop'],
  models: looseModels(yardLayout, new Set(['bench'])),
  views: () => benchViews('yard', yardFile, YARD_COMPANIONS),
  open: openYard,
};
