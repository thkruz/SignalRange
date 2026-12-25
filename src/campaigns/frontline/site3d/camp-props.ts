/**
 * @file camp-props - Furniture of the shared model library that stands in the camp
 * @description The rest of the camp is one model with everything where it was built. These are files of their own, so the
 * layout file alone says where they stand. All of them are in the tent.
 */

import { loadModel } from '@app/cctv/scene/load-model';
import { partTransform } from '@app/site3d/layout/transform';
import { Matrix4, type Object3D } from 'three';
import { campCatalog, campLayout } from './camp-places';

const LIBRARY = '/cctv/vermont/indoor/props/';

/** From the axes of the model to the camp */
export function propPlace(part: string): Matrix4 {
  const place = partTransform(campLayout, campCatalog, part);
  if (place.ok === false) throw new Error(`the camp has no place for ${part}`);
  const [x, y, z] = place.turn;

  return new Matrix4().set(...x, place.at[0], ...y, place.at[1], ...z, place.at[2], 0, 0, 0, 1);
}

/** Every prop of the layout, where it stands. One that cannot be loaded is left out: the camp works without it. */
export async function openCampProps(open: (url: string) => Promise<Object3D> = loadModel): Promise<ReadonlyMap<string, Object3D>> {
  const props = campLayout.items.filter((i) => i.prop);
  const opened = await Promise.all(
    props.map(async ({ part, model }) => {
      try {
        const prop = await open(`${LIBRARY}${model}.glb`);
        prop.applyMatrix4(propPlace(part));
        prop.updateMatrixWorld(true);

        return [[part, prop]] as const;
      } catch (error) {
        console.warn(`The camp stands without its ${part}:`, error);

        return [];
      }
    })
  );

  return new Map(opened.flat());
}
