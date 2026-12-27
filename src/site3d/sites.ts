/**
 * @file sites - The stations that have rooms, one entry for each `layout/<id>-site.json`
 * @description What differs from one station's rooms to another's: the layout, the cables, the folder of the models, and
 * the places in the rooms that the code has to know. The game and the level editor read the same list.
 */
import { layAhead } from './cables/laid-ahead';
import type { CableChoices } from './cables/route-cables';
import { faultedSite } from './faults/fault-state';
import type { PartKey, RoomShape, SiteLayout, Spot } from './layout/site-layout';
import type { StationFiles } from './station-file-types';
import { STATION_FILES } from './station-files';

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
  /** The station it was made from, by the name in the address of the level editor */
  readonly from?: string;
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

export function stationSite({ site, layout, cables, light }: StationFiles): StationSite {
  return {
    station: layout.station,
    name: site.name,
    assets: site.assets,
    ...(site.from === undefined ? {} : { from: site.from }),
    ...plansOf(fileOf(layout), cables),
    light,
    hasModeledCables: site.hasModeledCables,
  };
}

/** By the name in the address of the level editor. The level editor adds a station that was made after the page was built. */
export const SITES: Record<string, StationSite> = Object.fromEntries(Object.entries(STATION_FILES).map(([id, files]) => [id, stationSite(files)]));

/** The rooms of a station by its id, such as GW-01 */
export const siteOfStation = (station: string): StationSite | undefined =>
  faultedSite(station) ?? (Object.hasOwn(SITES, station.toLowerCase()) ? SITES[station.toLowerCase()] : undefined);

/** The site whose models are in this folder, however the address before it looks. Copies that share the folder are not meant. */
export function siteOfAssets(folder: string): StationSite {
  const sites = Object.values(SITES).filter(({ assets }) => folder.endsWith(assets.replace(/^cctv\//u, '')));
  const site = sites.find(({ from }) => from === undefined) ?? sites[0];
  if (!site) throw new Error(`no station has its rooms in ${folder}`);

  return site;
}

/** The room a mission's own station has: the first station of the mission, whatever the console has selected */
export const homeStation = <T>(stations: readonly T[]): T | undefined => stations[0];
