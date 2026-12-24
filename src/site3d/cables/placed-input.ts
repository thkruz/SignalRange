import { add, turned, turnOf } from '../layout/pose';
import type { CableLink, SiteLayout } from '../layout/site-layout';
import type { ResolvedPort } from './ports';
import type { CableInput } from './route-cables';
import type { Body } from './space';

/** Cables between connectors that the caller has placed, in a room that stays as it is. Plain data. */
export interface PlacedInput {
  readonly kind: 'placed';
  readonly room: SiteLayout;
  readonly cables: readonly CableLink[];
  readonly ports: readonly (readonly [ref: string, port: ResolvedPort])[];
  readonly bodies: readonly Body[];
}

export const NOTHING_FITTED: CableInput['fittings'] = { outlets: {}, wallSockets: {}, exits: [] };

/** What the router works from */
export function placedInput({ room, cables, bodies, ports: list }: PlacedInput): CableInput {
  const ports = new Map(list);

  return {
    layout: { ...room, cables },
    placement: {
      port: (ref) => ports.get(ref),
      place: (part, at) => {
        const item = room.items.find((i) => i.part === part);

        return item && add(item.at, turned(turnOf(item.rot), at));
      },
      bodies,
    },
    fittings: room.fittings ?? NOTHING_FITTED,
  };
}
