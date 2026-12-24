/**
 * @file places - The rooms a 3D bench can stand in
 * @description A mission names one in its station config (`bench3d`); without one the drawn bench is shown.
 */

import type { PartsCatalog, SiteLayout, Spot, Vec3 } from '@app/site3d/layout/site-layout';
import type { Camera, Object3D, Scene, WebGLRenderer } from 'three';
import type { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

export interface BenchPlace {
  layout: SiteLayout;
  catalog: PartsCatalog;
  /** Room of the layout the bench is in */
  room: string;
  /** Item of the layout the equipment stands on */
  bench: string;
  /** Faces of the walls around the bench: the one behind it (z), and those at its sides (x, either way) */
  walls: { back: number; side: number };
  /** Where an antenna can stand: on the bench (x and z from the middle of its top), the sill, or the mast */
  antenna: {
    bench: readonly [number, number];
    sill: Vec3;
    mast: { seat: Vec3; mark: Vec3; wall: { part: string; port: string } };
  };
  /** Equipment that is out only in missions that use it */
  spare: readonly string[];
  /** Places to stand that the layout does not have */
  spots: readonly Spot[];
  /** Spot the player starts at */
  spot: string;
  /** Spots the player can go to by name, in the order offered; the first is the start */
  visits: readonly { spot: string; name: string }[];
  /** The points the camera passes between two places */
  route(from: Vec3, to: Vec3): Vec3[];
  /** Build the room, with everything that stands in it except the items in `skip` */
  furnish(scene: Scene, renderer: WebGLRenderer, skip: ReadonlySet<string>): Promise<FurnishedRoom>;
}

export interface FurnishedRoom {
  /** A model of the room's kit, fetched once; null when there is none */
  model(name: string): Promise<Object3D | null>;
  /** Not for picking */
  overlays: readonly Object3D[];
  contactShading(camera: Camera): GTAOPass;
  dispose(): void;
}

/** Near enough to hit a connector with the pointer, far enough to see every part */
const CLOSE_TO_BENCH: Spot = { id: 'work', name: 'Work at the bench', room: 'shack', eye: [0.27, 1.3, -0.28], look: [0.27, 0.8, -0.86] };

/** From the yard, looking up at the mast: its own antenna on top, and the bracket for the carried one at its side */
const MAST_TOP: Spot = { id: 'mast-top', name: 'Top of the mast', room: 'yard', eye: [0.9, 1.55, -4.6], look: [1.5, 3.35, -6.4] };

const PLACES = {
  shack: async (): Promise<BenchPlace> => {
    const [{ shackLayout, shackCatalog }, { shackRoute }] = await Promise.all([
      import('@app/campaigns/ham-sdr/site3d/shack-layout'),
      import('@app/campaigns/ham-sdr/site3d/shack-place'),
    ]);

    return {
      layout: shackLayout,
      catalog: shackCatalog,
      room: 'shack',
      bench: 'bench',
      walls: { back: -1.28, side: 1.33 },
      antenna: {
        bench: [-0.5, -0.04],
        sill: [0.5, 1.04, -1.215],
        mast: { seat: [1.5, 2.685, -6.15], mark: [1.45, 0.95, -6.25], wall: { part: 'wall-plate', port: 'Antenna C' } },
      },
      spare: ['sdr-transceiver', 'antenna-tripod'],
      spots: [CLOSE_TO_BENCH, MAST_TOP],
      spot: CLOSE_TO_BENCH.id,
      visits: [
        { spot: CLOSE_TO_BENCH.id, name: 'Bench' },
        { spot: 'shelf', name: 'Parts shelf' },
        { spot: 'window', name: 'Window' },
        { spot: 'mast', name: 'Mast' },
        { spot: MAST_TOP.id, name: 'Mast top' },
      ],
      route: shackRoute,
      furnish: async (scene, renderer, skip) => {
        const [{ furnishShack, shadeContacts }, { shackModels }] = await Promise.all([
          import('@app/campaigns/ham-sdr/site3d/shack-scene'),
          import('@app/campaigns/ham-sdr/site3d/shack-items'),
        ]);
        const anisotropy = renderer.capabilities.getMaxAnisotropy();
        const open = await shackModels(anisotropy);
        const shack = await furnishShack(scene, open, anisotropy, skip);
        shack.takeReflections(renderer);

        return {
          model: (name) => open(name).catch(() => null),
          overlays: shack.overlays,
          contactShading: (camera) => shadeContacts(scene, camera, shack.overlays),
          dispose: () => shack.dispose(),
        };
      },
    };
  },
};

export type BenchPlaceId = keyof typeof PLACES;

export const openPlace = (id: BenchPlaceId): Promise<BenchPlace> => PLACES[id]();
