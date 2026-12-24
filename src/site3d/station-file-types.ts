import type { CableChoices } from './cables/route-cables';
import type { PartKey, SiteLayout } from './layout/site-layout';

/** `<id>-site.json`: what a station is, beside where its things stand. This file makes a layout a station. */
export interface SiteFile {
  readonly name: string;
  /** The folder of the room models under public/. A copy has that of its source until its own light is baked. */
  readonly assets: string;
  /** The room models also hold fixed cables, for the room without the amplifier rack */
  readonly hasModeledCables: boolean;
  /** The station it was made from, by the name in the address of the level editor */
  readonly from?: string;
  /** Color the wall pictures of a shell are multiplied by, for the next light bake: `{"ops-room": "#d5e0e4"}` */
  readonly walls?: Readonly<Record<string, string>>;
}

export interface StationFiles {
  readonly site: SiteFile;
  readonly layout: SiteLayout;
  readonly cables: () => Promise<CableChoices>;
  readonly light: () => Promise<Readonly<Record<PartKey, string>>>;
}
