import { existsSync } from 'node:fs';
import catalogFile from '../../catalog/parts-catalog.json';
import type { CableLink, PartsCatalog, SiteLayout } from '../../layout/site-layout';
import layoutFile from '../../layout/vt-01.json';
import choices from '../../layout/vt-01-cables.json';
import { placementOf } from '../placement';
import type { CableChoices, CableInput } from '../route-cables';

/** A checkout without the private art has no station to show the cables in */
export const hasArt = existsSync('src/private/art/equipment/layout.json');

export type Station = SiteLayout;

export const catalog = catalogFile as unknown as PartsCatalog;

export function loadVt01(): { station: Station; input: (s: Station) => CableInput } {
  const station = layoutFile as unknown as Station;
  const fittings = station.fittings ?? { outlets: {}, wallSockets: {}, exits: [] };

  return { station, input: (s) => ({ layout: s, placement: placementOf(s, catalog), fittings, choices: choices as CableChoices }) };
}

export const withLinks = (s: Station, cables: readonly CableLink[]): Station => ({ ...s, cables });
