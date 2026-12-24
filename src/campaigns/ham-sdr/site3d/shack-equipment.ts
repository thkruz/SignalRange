/**
 * @file shack-equipment - Where the equipment of the Technician missions stands in the radio shack
 * @description The layout has the receive bench that every mission shares. These places are for equipment that is out only
 * in the missions that use it. Pure; meters, in the axes of the room.
 */

import { EQUIPMENT } from '@app/ham/ui/bench3d/places';
import type { PlacedItem, SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';

/** Height of the bench top, and of the shelf under it that holds the supplies */
const TOP = 0.76;
const UNDER = 0.36;

interface Home {
  at: Vec3;
  /** Degrees around the vertical */
  yaw?: number;
}

const onTop = (x: number, z: number, yaw = 0): Home => ({ at: [x, TOP, z], yaw });
const under = (x: number, z: number): Home => ({ at: [x, UNDER, z] });

/** By model: clear of the laptop, the receiver, the lamp and of what the same mission puts out; one place for each copy */
const HOMES: Readonly<Record<string, readonly Home[]>> = {
  'ant-analyzer': [onTop(0.76, -0.72)],
  'ham-dipole-050': [onTop(0.62, -1.06)],
  'practice-board': [onTop(0.48, -0.76)],
  'ht-fm': [onTop(0.47, -0.8)],
  'ht-dmr': [onTop(0.64, -0.8)],
  // Their connectors are at the back
  'mob-radio': [onTop(0.6, -0.83)],
  'swr-meter': [onTop(0.79, -0.8)],
  'dummy-load-100w': [onTop(0.46, -0.84, 180)],
  'ham-uhf-barrel': [onTop(0.33, -0.66)],
  'packet-interface': [onTop(0.25, -0.98)],
  'psu-clean': [under(0.3, -0.97)],
  battery: [under(0.5, -0.92)],
  'psu-noisy': [under(0.55, -0.93), under(0.75, -0.93)],
  'psu-charger': [onTop(0.415, -1.0)],
  'yagi-df': [{ at: [-1.55, 1.45, -0.1], yaw: -90 }],
};

/** The room with a place for each of these models that the layout itself has none for */
export function withEquipment(layout: SiteLayout, models: Iterable<string | null>): SiteLayout {
  const known = new Set(layout.items.map((i) => i.model));
  const count = new Map<string, number>();
  const extra = [...models].flatMap((model): PlacedItem[] => {
    if (!model || known.has(model)) return [];
    const copy = count.get(model) ?? 0;
    const home = HOMES[model]?.[copy];
    if (!home) return [];
    count.set(model, copy + 1);

    return [{ part: `${EQUIPMENT}${model}${copy ? `-${copy + 1}` : ''}`, model, at: home.at, rot: [0, home.yaw ?? 0, 0], room: 'shack' }];
  });

  return { ...layout, items: [...layout.items, ...extra] };
}
