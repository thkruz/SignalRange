import catalogFile from '../catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '../layout/site-layout';
import { NOTHING_FITTED } from './placed-input';
import { placementOf } from './placement';
import type { CableInput } from './route-cables';

/** Everything that says where the cables of a station go. Plain data: the connectors and solid parts come from the catalog. */
export interface StationInput {
  readonly kind: 'station';
  readonly layout: SiteLayout;
  readonly choices?: CableInput['choices'];
}

/** What the router works from */
export const stationInput = ({ layout, choices }: StationInput): CableInput => ({
  layout,
  placement: placementOf(layout, catalogFile as unknown as PartsCatalog),
  fittings: layout.fittings ?? NOTHING_FITTED,
  choices,
});
