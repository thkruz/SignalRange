/**
 * @file places - The rooms a 3D bench can stand in
 * @description A mission names one in its station config (`bench3d`); without one it is the shack.
 */

import type { EyeRoom } from '@app/site3d/interaction/camera';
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
  /** Where an antenna can stand: on the bench (x and z from the middle of its top), the sill, or the mast. Null: not used here. */
  antenna: {
    bench: readonly [number, number];
    sill: Vec3;
    mast: { seat: Vec3; mark: Vec3; wall: { part: string; port: string } };
    /** Faces of the walls around the bench: the one behind it (z), those at its sides (x, either way), and the ceiling (y) */
    walls: { back: number; side: number; top: number };
  } | null;
  /** Where the eye may be when it looks closely at something in the room. Left out: there are no walls. */
  eyeRoom?: EyeRoom;
  /** The jack the lead of an antenna in the yard comes in at. Null: the antennas are here, and their cables go to them. */
  outside: { part: string; port: string } | null;
  /** The room with a place for each of these models that the layout itself has none for */
  equip(layout: SiteLayout, models: Iterable<string | null>): SiteLayout;
  /** By model of an antenna away from the bench: the points its cable passes, from the antenna to the edge of the bench */
  feeds?: Readonly<Record<string, readonly Vec3[]>>;
  /** By model of a radio: the supply that `equip` stands beside it, for a station that has no supply of its own */
  supplies?: Readonly<Record<string, { port: string; from: string; out: string }>>;
  /** Equipment that is out only in missions that use it */
  spare: readonly string[];
  /** Places to stand that the layout does not have */
  spots: readonly Spot[];
  /** Spot the player starts at */
  spot: string;
  /** Spots the player can go to by name, in the order offered; the first is the start */
  visits: readonly { spot: string; name: string /** Offered only while this model is in the room */; with?: string }[];
  /** The points the camera passes between two places */
  route(from: Vec3, to: Vec3): Vec3[];
  /** Build the room, with everything in `layout` that stands in it except the items in `skip` */
  furnish(scene: Scene, renderer: WebGLRenderer, skip: ReadonlySet<string>, layout: SiteLayout, loading: RoomLoading): Promise<FurnishedRoom>;
}

export interface RoomLoading {
  /** The loading got further */
  step(phase: string): void;
  /** Models the caller asks for as soon as the room stands: they load beside it */
  soon: readonly string[];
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

/** The shelf under the bench, where the supplies and the battery stand */
const UNDER_BENCH: Spot = { id: 'under-bench', name: 'Under the bench', room: 'shack', eye: [0.5, 0.86, 0.12], look: [0.5, 0.46, -0.9] };

/** Where the leads of the antennas in the yard come in, right of the bench */
const WALL_PLATE: Spot = { id: 'wall-plate', name: 'Wall plate', room: 'shack', eye: [0.72, 1.42, -0.55], look: [1.08, 1.14, -1.28] };

/** The direction finding antenna hangs on the left wall */
const WALL_ANTENNA: Spot = { id: 'wall-antenna', name: 'Antenna on the wall', room: 'shack', eye: [0.1, 1.5, 0.1], look: [-1.55, 0.95, -0.1] };

/** Items of the layout that a mission's equipment adds; they may stand anywhere in the room */
export const EQUIPMENT = 'equipment-';

/** From the yard, looking up at the mast: its own antenna on top, and the bracket for the carried one at its side */
const MAST_TOP: Spot = { id: 'mast-top', name: 'Top of the mast', room: 'yard', eye: [0.9, 1.55, -4.6], look: [1.5, 3.35, -6.4] };

/** The shack without the last hand's width before its walls, floor and ceiling */
const SHACK_AIR: EyeRoom = { low: [-1.48, 0.1, -1.18], high: [1.48, 2.18, 1.18] };

const PLACES = {
  /** Riley's back yard: a folding table, and the antennas standing on the grass behind it */
  yard: async (): Promise<BenchPlace> => (await import('@app/campaigns/ham-sdr/site3d/yard-place')).yardPlace,
  shack: async (): Promise<BenchPlace> => {
    const [{ shackLayout, shackCatalog }, { shackRoute }, { withEquipment, antennaSeats }] = await Promise.all([
      import('@app/campaigns/ham-sdr/site3d/shack-layout'),
      import('@app/campaigns/ham-sdr/site3d/shack-place'),
      import('@app/campaigns/ham-sdr/site3d/shack-equipment'),
    ]);

    const seats = antennaSeats();

    return {
      layout: shackLayout,
      catalog: shackCatalog,
      room: 'shack',
      bench: 'bench',
      antenna: {
        bench: seats.bench,
        sill: seats.sill,
        mast: { ...seats.mast, wall: { part: 'wall-plate', port: 'Antenna C' } },
        walls: { back: -1.28, side: 1.33, top: 2.3 },
      },
      eyeRoom: SHACK_AIR,
      outside: { part: 'wall-plate', port: 'Antenna B' },
      equip: withEquipment,
      spare: ['sdr-transceiver', 'antenna-tripod'],
      spots: [CLOSE_TO_BENCH, MAST_TOP, UNDER_BENCH, WALL_ANTENNA, WALL_PLATE],
      spot: CLOSE_TO_BENCH.id,
      visits: [
        { spot: CLOSE_TO_BENCH.id, name: 'Bench' },
        { spot: 'shelf', name: 'Parts shelf' },
        { spot: UNDER_BENCH.id, name: 'Under the bench', with: 'power-shelf' },
        { spot: WALL_PLATE.id, name: 'Wall plate', with: 'outside-lead' },
        { spot: WALL_ANTENNA.id, name: 'Antenna on the wall', with: 'yagi-df' },
        { spot: 'window', name: 'Window' },
        { spot: 'mast', name: 'Mast' },
        { spot: MAST_TOP.id, name: 'Mast top' },
      ],
      route: shackRoute,
      furnish: async (scene, renderer, skip, _layout, { step, soon }) => {
        const [{ furnishShack, savedReflections, shadeContacts }, { shackModels }] = await Promise.all([
          import('@app/campaigns/ham-sdr/site3d/shack-scene'),
          import('@app/campaigns/ham-sdr/site3d/shack-items'),
        ]);
        const anisotropy = renderer.capabilities.getMaxAnisotropy();
        const saved = savedReflections();
        const models = await shackModels(anisotropy);
        step('room');
        const open: typeof models = (name) => models(name).finally(() => step(name));
        for (const name of soon) open(name).catch(() => undefined); // whoever uses it hears of the failure
        const shack = await furnishShack(scene, open, anisotropy, skip);
        step('reflections');
        shack.takeReflections(renderer, await saved);

        return {
          model: (name) =>
            open(name).catch((error: unknown) => {
              console.warn(`No model ${name}, a plain shape stands in:`, error);

              return null;
            }),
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
