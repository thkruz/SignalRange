/** @file shack-equipment - The equipment of the Technician missions in the radio shack, and the places for a carried antenna */

import type { SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { inRoom, withPieces } from './mission-equipment';
import { shackFile } from './shack-layout';

/** The room with a place for each of these models that the layout itself has none for */
export const withEquipment = (layout: SiteLayout, models: Iterable<string | null>): SiteLayout => withPieces(layout, shackFile, models);

function placeOf(file: SiteLayout, part: string): Vec3 {
  const item = file.items.find((i) => i.part === part);
  if (!item) throw new Error(`The layout of the radio bench has no ${part}`);

  return inRoom(file, item).at;
}

/** Height of the point the player looks at when he puts the antenna on the mast, and its distance from the bracket */
const MARK: Vec3 = [-0.05, -1.735, -0.1];
const tidy = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Where a carried antenna can stand: `bench` is measured from the middle of the bench top */
export function antennaSeats(file: SiteLayout = shackFile): { bench: readonly [number, number]; sill: Vec3; mast: { seat: Vec3; mark: Vec3 } } {
  const [bench, onBench, sill, seat] = ['bench', 'seat-bench', 'antenna-tripod', 'seat-mast'].map((part) => placeOf(file, part));

  return {
    bench: [tidy(onBench[0] - bench[0]), tidy(onBench[2] - bench[2])],
    sill,
    mast: { seat, mark: [tidy(seat[0] + MARK[0]), tidy(seat[1] + MARK[1]), tidy(seat[2] + MARK[2])] },
  };
}
