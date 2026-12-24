/**
 * @file shack-equipment - Where the equipment of the Technician missions stands on the bench of the radio shack
 * @description The layout has the receive bench that every mission shares. These places are for equipment that is out only
 * in the missions that use it. Pure; meters, in the axes of the room.
 */

import type { PlacedItem, SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';

/** Height of the bench top */
const TOP = 0.76;

/** By model: x and z of its middle, clear of the laptop, the receiver, the lamp and of what the same mission puts out */
const HOMES: Readonly<Record<string, readonly [number, number]>> = {
  'ant-analyzer': [0.76, -0.72],
  'ham-dipole-050': [0.62, -1.06],
  'practice-board': [0.48, -0.76],
  'ht-fm': [0.47, -0.8],
  'ht-dmr': [0.64, -0.8],
};

/** The room with a place for each of these models that the layout itself has none for */
export function withEquipment(layout: SiteLayout, models: Iterable<string | null>): SiteLayout {
  const known = new Set(layout.items.map((i) => i.model));
  const extra = [...new Set(models)].flatMap((model): PlacedItem[] => {
    const home = model !== null && !known.has(model) ? HOMES[model] : undefined;
    if (!model || !home) return [];
    const at: Vec3 = [home[0], TOP, home[1]];

    return [{ part: `equipment-${model}`, model, at, rot: [0, 0, 0], room: 'shack' }];
  });

  return { ...layout, items: [...layout.items, ...extra] };
}
