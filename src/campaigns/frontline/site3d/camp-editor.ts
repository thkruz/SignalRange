/** @file camp-editor - The Campaign 6 camp in the level editor (src/site3d/editor/scenes) */
import type { SceneSite, SceneStage } from '@app/site3d/editor/scenes/scene-site';
import { AgXToneMapping, type BufferGeometry, Group, Mesh, PCFShadowMap, PerspectiveCamera, WebGLRenderer } from 'three';
import built from './camp.json';
import { campCatalog, campLayout, campOrigins, movesOf } from './camp-places';
import { propPlace } from './camp-props';
import { buildWorld, moveGeometry, type SceneLayout } from './world';

const CABLES = ['skylink-cable', 'skylink-cable-inside', 'vsat-ifl', 'vsat-ifl-inside', 'generator-lead', 'generator-lead-inside', 'skylink-power', 'table-wiring'];

async function openCamp(canvas: HTMLCanvasElement): Promise<SceneStage> {
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = AgXToneMapping;
  renderer.setPixelRatio(1);
  // As it was built: the editor moves the things, and the layout may change at any time
  const world = await buildWorld('camp', built as unknown as SceneLayout, renderer);
  world.setHour('day');
  world.setWeather('clear');
  world.relight(renderer);
  for (const { part } of campLayout.items) world.items.get(part)?.removeFromParent();
  const cables = CABLES.flatMap((name) =>
    (world.items.get(name)?.children ?? []).flatMap((o) => (o instanceof Mesh ? [{ name, now: o.geometry as BufferGeometry, was: o.geometry.clone() as BufferGeometry }] : []))
  );

  return {
    renderer,
    scene: world.scene,
    camera: new PerspectiveCamera(50, 1, 0.03, 400),
    make: (part) => {
      const item = world.items.get(part);
      if (!item) return Promise.reject(new Error(`the camp has no ${part}`));
      const inner = item.clone(true);
      const built = campOrigins[part];
      if (built) inner.position.set(-built[0], -built[1], -built[2]);
      else inner.applyMatrix4(propPlace(part).invert());

      return Promise.resolve(new Group().add(inner));
    },
    follow: (layout) => {
      const moves = movesOf(layout);
      for (const { name, now, was } of cables) moveGeometry(now, moves, name, was);
    },
    dispose: () => {
      for (const { was } of cables) was.dispose();
      world.dispose();
    },
  };
}

export const campSite: SceneSite = {
  station: campLayout.station,
  name: 'Camp',
  layout: campLayout,
  catalog: campCatalog,
  campaign: 'frontline',
  fixed: new Set(),
  needed: [],
  models: new Set(),
  open: openCamp,
};
