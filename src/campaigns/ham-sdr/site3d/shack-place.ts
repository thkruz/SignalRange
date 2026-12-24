/**
 * @file shack-place - What can be pointed at in the radio shack before any lesson adds to it
 */

import type { Object3D } from 'three';
import type { PickablePart, Place } from '../../../site3d/interaction/place';
import type { Vec3 } from '../../../site3d/interaction/projection';
import { shackCatalog, shackLayout } from './shack-layout';

interface Look {
  spot: string;
  name?: string;
  size: number;
  dir: Vec3;
  at?: Vec3;
}

/** The parts that are more than furniture. Models without an entry are not lit up or clicked. */
const LOOKS: Readonly<Record<string, Look>> = {
  laptop: { spot: 'laptop', name: 'Laptop', size: 0.34, dir: [0, 0.35, 1] },
  'sdr-dongle': { spot: 'connectors', size: 0.14, dir: [0.35, 0.8, 1] },
  'sdr-transceiver': { spot: 'connectors', size: 0.2, dir: [0, 0.7, 1] },
  'antenna-tripod': { spot: 'window', name: 'Dipole antenna', size: 0.5, dir: [0, 0.15, 1] },
  'wall-plate': { spot: 'connectors', size: 0.24, dir: [-0.2, 0.1, 1] },
  'usb-hub': { spot: 'shelf', size: 0.16, dir: [0, 0.7, 1] },
  attenuator: { spot: 'shelf', size: 0.08, dir: [0, 0.8, 1] },
  terminator: { spot: 'shelf', size: 0.07, dir: [0, 0.8, 1] },
  'sma-bnc': { spot: 'shelf', size: 0.08, dir: [0, 0.8, 1] },
  mast: { spot: 'mast', size: 2.6, dir: [-0.35, -0.35, 1], at: [1.5, 3.7, -6.5] },
};

export function shackPlace(objects: ReadonlyMap<string, Object3D>): Place {
  const parts = shackLayout.items.flatMap(({ part, model }): PickablePart[] => {
    const [look, object] = [LOOKS[part], objects.get(part)];
    if (!look || !object) return [];
    const { spot, name, ...closeup } = look;

    return [{ id: part, name: name ?? shackCatalog[model]?.title ?? part, object, spot, closeup }];
  });

  return { spots: shackLayout.spots, parts: () => parts };
}

/** Between the bench and the yard the camera goes through the window, over the antenna on the sill */
export function shackRoute(from: Vec3, to: Vec3): Vec3[] {
  const isOutside = (at: Vec3): boolean => at[2] < -1.4;
  if (isOutside(from) === isOutside(to)) return [];
  const way: Vec3[] = [
    [0.38, 1.5, -1.05],
    [0.38, 1.5, -1.8],
  ];

  return isOutside(to) ? way : way.reverse();
}
