/**
 * @file pick-rules - What each piece of the Campaign 6 site counts for when the player points at it
 * @description A plug is a part of its lead's model and a cord may run through a model it shares with others, so pieces of
 * these are told apart here (cut out in connectors.ts).
 */

import type { Claim } from '@app/site3d/interaction/pick-areas';
import type { PickRules, Piece } from '@app/site3d/interaction/picker';
import { CONNECTIONS, CORD_ITEMS, type Cord } from './connectors';
import { KIT_THINGS } from './kit-things';
import { cordKey, TARGETS } from './site3d-map';

const CORD = cordKey('');

export interface SitePiece extends Piece {
  connector?: string;
  cord?: Cord;
}

/** How a target is picked, by the kind of thing it is */
export function claimOf(key: string): Claim {
  if (key.startsWith(CORD)) {
    return { key, kind: 'cable' };
  }
  const anchor = TARGETS[key];
  if (key in KIT_THINGS) {
    return { key, kind: 'exact' };
  }
  if ('cable' in anchor) {
    return { key, kind: 'cable' };
  }
  const connection = CONNECTIONS[key];

  return connection ? { key, kind: 'plug', over: [connection.device, key.split(':')[0], cordKey(key)] } : { key, kind: 'exact' };
}

/** The place in `claims` (plus one) that a piece of the scene counts for, 0 when nobody asks for it */
export function claimFor(piece: SitePiece, claims: readonly Claim[]): number {
  const own = claims.findIndex((c) => c.key === piece.connector);
  if (piece.connector && own >= 0) {
    return own + 1;
  }
  const cord = piece.cord ?? CORD_ITEMS[piece.item] ?? (piece.connector ? { plugs: [piece.connector], things: [] } : null);
  if (cord) {
    // The plug that comes first among the claims: those of the close-up itself are ahead of the ones that only pass by
    const plug = claims.findIndex((c) => c.key.startsWith(CORD) && cord.plugs.includes(c.key.slice(CORD.length)));
    const thing = plug >= 0 ? plug : (cord.things.map((t) => claims.findIndex((c) => c.key === cordKey(t))).find((i) => i >= 0) ?? -1);
    if (thing >= 0) {
      return thing + 1;
    }
  }

  return (
    claims.findIndex(({ key }) => {
      if (key.startsWith(CORD)) {
        return false;
      }
      const anchor = TARGETS[key];
      if ('parts' in anchor) {
        return anchor.parts.includes(piece.item) || (anchor.also?.includes(piece.item) ?? false);
      }
      if ('cable' in anchor) {
        return piece.item === anchor.cable || piece.item === `${anchor.cable}-inside`;
      }

      return 'corners' in anchor && piece.item === key;
    }) + 1
  );
}

/** Ropes are in front of everything and in nobody's way */
export const PICK_RULES: PickRules<SitePiece> = { claimOf, claimFor, through: (mesh) => (mesh.material as { name?: string }).name === 'Rope' };
