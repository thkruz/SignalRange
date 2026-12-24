/**
 * @file sites - The stations that have rooms, one entry each
 * @description What differs from one station's rooms to another's: the layout, the cables, the folder of the models, and
 * the places in the rooms that the code has to know. The game and the level editor read the same list.
 */
import { layAhead } from './cables/laid-ahead';
import type { CableChoices } from './cables/route-cables';
import galwayFile from './layout/gw-01.json';
import type { PartKey, RoomShape, SiteLayout, Spot } from './layout/site-layout';
import vermontFile from './layout/vt-01.json';

/** The shape of the rooms, and the places to stand in them */
export type StationRooms = RoomShape & { readonly spots: readonly Spot[] };

export interface StationSite {
  /** Station id, such as VT-01 */
  readonly station: string;
  readonly name: string;
  /** The folder of the room models under public/ */
  readonly assets: string;
  readonly layout: () => Promise<SiteLayout>;
  /** The lanes that were found for the cables, for a page that lays them itself */
  readonly savedChoices: () => Promise<CableChoices>;
  /** The same for a room of the game. It waits until the cables are laid beside the page. */
  readonly choices: () => Promise<CableChoices>;
  /** For which placement the light was baked: see editor/light.ts */
  readonly light: () => Promise<Readonly<Record<PartKey, string>>>;
  readonly rooms: StationRooms;
  /** The room models also hold fixed cables, for the room without the amplifier rack */
  readonly hasModeledCables: boolean;
}

const fileOf = (file: unknown): SiteLayout & { readonly shape: RoomShape } => file as SiteLayout & { shape: RoomShape };
export const roomsOf = (layout: SiteLayout): StationRooms | undefined => layout.shape && { ...layout.shape, spots: layout.spots };

function plansOf(file: SiteLayout & { readonly shape: RoomShape }, savedChoices: StationSite['savedChoices']): Pick<StationSite, 'layout' | 'savedChoices' | 'choices' | 'rooms'> {
  const { shape, spots } = file;

  return {
    // The rooms have to be known before anything of them is loaded, so the layout is part of the page
    layout: () => Promise.resolve(file),
    savedChoices,
    choices: async () => {
      const choices = await savedChoices();
      // Only rooms with the full look have a place for reflections behind the racks, and round cables
      await layAhead(file, choices, shape.reflections.behind !== undefined);

      return choices;
    },
    rooms: { ...shape, spots },
  };
}

/** By the name in the address of the level editor */
export const SITES: Readonly<Record<string, StationSite>> = {
  'vt-01': {
    station: 'VT-01',
    name: 'Vermont',
    assets: 'cctv/vermont/indoor/',
    ...plansOf(fileOf(vermontFile), async () => (await import('./layout/vt-01-cables.json')).default as CableChoices),
    light: async () => (await import('./layout/vt-01-light.json')).default,
    hasModeledCables: true,
  },
  'gw-01': {
    station: 'GW-01',
    name: 'Galway',
    assets: 'cctv/galway/indoor/',
    ...plansOf(fileOf(galwayFile), async () => (await import('./layout/gw-01-cables.json')).default as CableChoices),
    light: async () => (await import('./layout/gw-01-light.json')).default,
    hasModeledCables: false,
  },
};

/** The site whose models are in this folder, however the address before it looks */
export function siteOfAssets(folder: string): StationSite {
  const site = Object.values(SITES).find(({ assets }) => folder.endsWith(assets.replace(/^cctv\//u, '')));
  if (!site) throw new Error(`no station has its rooms in ${folder}`);

  return site;
}

/** The room a mission's own station has: the first station of the mission, whatever the console has selected */
export const homeStation = <T>(stations: readonly T[]): T | undefined => stations[0];
