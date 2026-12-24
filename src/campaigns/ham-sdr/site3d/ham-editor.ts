/** @file ham-editor - The radio bench and its yard in the level editor (src/site3d/editor/scenes) */
import type { SceneSite, SceneStage } from '@app/site3d/editor/scenes/scene-site';
import type { PartKey, SiteLayout } from '@app/site3d/layout/site-layout';
import { NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { shackModels } from './shack-items';
import { shackCatalog, shackLayout } from './shack-layout';
import { furnishShack } from './shack-scene';
import { yardCatalog, yardLayout } from './yard-place';
import { foldingTable, furnishYard } from './yard-scene';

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

async function openShack(canvas: HTMLCanvasElement): Promise<SceneStage> {
  const renderer = rendererOf(canvas);
  const scene = new Scene();
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const open = await shackModels(anisotropy);
  const shack = await furnishShack(scene, open, anisotropy, all(shackLayout));
  shack.takeReflections(renderer);

  return { renderer, scene, camera: cameraOf(), make: async (_, model) => (await open(model)).clone(true), dispose: () => shack.dispose() };
}

async function openYard(canvas: HTMLCanvasElement): Promise<SceneStage> {
  const renderer = rendererOf(canvas);
  const scene = new Scene();
  const yard = await furnishYard(scene, renderer, new Set(), { ...yardLayout, items: [] });
  const make = async (_: PartKey, model: string) => {
    if (model === 'yard-table') return foldingTable(yardCatalog[model].size);
    const made = await yard.model(model);
    if (!made) throw new Error(`the model ${model} did not load`);

    return made.clone(true);
  };

  return { renderer, scene, camera: cameraOf(), make, dispose: () => yard.dispose() };
}

const CAMPAIGN = 'ham-sdr';
const looseModels = (layout: SiteLayout, fixed: ReadonlySet<PartKey>): Set<string> => new Set(layout.items.filter((i) => !fixed.has(i.part)).map((i) => i.model));
const inPicture = new Set(shackLayout.items.filter((i) => i.baked).map((i) => i.part));

export const shackSite: SceneSite = {
  station: shackLayout.station,
  name: 'Radio bench',
  layout: shackLayout,
  catalog: shackCatalog,
  campaign: CAMPAIGN,
  // The light of the room is a picture, and these are in it
  fixed: inPicture,
  needed: ['laptop', 'sdr-dongle', 'sdr-transceiver', 'wall-plate', 'antenna-tripod', 'dipole-base', 'whip-long.L', 'whip-long.R'],
  models: looseModels(shackLayout, inPicture),
  open: openShack,
};

export const yardSite: SceneSite = {
  station: yardLayout.station,
  name: 'Radio yard',
  layout: yardLayout,
  catalog: yardCatalog,
  campaign: CAMPAIGN,
  fixed: new Set(),
  straight: new Set(['bench']),
  needed: ['bench', 'laptop'],
  models: looseModels(yardLayout, new Set(['bench'])),
  open: openYard,
};
