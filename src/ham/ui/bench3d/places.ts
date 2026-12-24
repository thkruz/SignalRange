/**
 * @file places - The rooms a 3D bench can stand in
 * @description A mission names one in its station config (`bench3d`); without one the drawn bench is shown.
 */

import type { PartsCatalog, SiteLayout, Spot } from '@app/site3d/layout/site-layout';

export interface BenchPlace {
  layout: SiteLayout;
  catalog: PartsCatalog;
  /** Room of the layout the bench is in */
  room: string;
  /** Item of the layout the equipment stands on */
  bench: string;
  /** Equipment that is out only in missions that use it */
  spare: readonly string[];
  /** Places to stand that the layout does not have */
  spots: readonly Spot[];
  /** Spot the player starts at */
  spot: string;
}

/** Near enough to hit a connector with the pointer, far enough to see every part */
const CLOSE_TO_BENCH: Spot = { id: 'work', name: 'Work at the bench', room: 'shack', eye: [0.27, 1.3, -0.28], look: [0.27, 0.8, -0.86] };

const PLACES = {
  shack: async (): Promise<BenchPlace> => {
    const { shackLayout, shackCatalog } = await import('@app/campaigns/ham-sdr/site3d/shack-layout');

    return {
      layout: shackLayout,
      catalog: shackCatalog,
      room: 'shack',
      bench: 'bench',
      spare: ['sdr-transceiver', 'antenna-tripod'],
      spots: [CLOSE_TO_BENCH],
      spot: CLOSE_TO_BENCH.id,
    };
  },
};

export type BenchPlaceId = keyof typeof PLACES;

export const openPlace = (id: BenchPlaceId): Promise<BenchPlace> => PLACES[id]();
