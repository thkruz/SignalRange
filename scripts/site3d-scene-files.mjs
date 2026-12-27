/**
 * The scenes of the level editor that are not stations: where the layout file of each is, and its own parts beside the shared catalog.
 * The names are those of src/site3d/editor/scenes/scene-sites.ts.
 */
const HAM = 'src/campaigns/ham-sdr/site3d/';
const CAMP = 'src/campaigns/frontline/site3d/';

const SCENE_FILES = {
  'ham-shack': { layout: `${HAM}shack.layout.json`, parts: [`${HAM}shack-parts.json`, `${HAM}equipment-parts.json`] },
  'ham-yard': { layout: `${HAM}yard.layout.json`, parts: [`${HAM}yard-parts.json`, `${HAM}equipment-parts.json`] },
  'c6-camp': { layout: `${CAMP}camp.layout.json`, parts: [`${CAMP}camp-parts.json`] },
};

export const sceneFile = (name) => (Object.hasOwn(SCENE_FILES, name) ? SCENE_FILES[name] : undefined);
export const SCENE_NAMES = Object.keys(SCENE_FILES);
