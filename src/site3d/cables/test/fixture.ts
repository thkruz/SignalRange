import type { SiteLayout, Vec3 } from '../../layout/site-layout';
import type { CableKind, CableRoute, ConnectorId } from '../format';
import { partOf, type ResolvedPort } from '../ports';
import type { CableInput } from '../route-cables';

type Link = readonly [id: string, from: string, to: string, kind: CableKind];
interface Port {
  readonly at: Vec3;
  readonly out: Vec3;
  readonly connector: ConnectorId;
}

export const tray = (id: string, y: number, z: number, kinds: readonly CableKind[] = ['lan', 'rf'], more: Partial<CableRoute> = {}): CableRoute => ({
  id,
  room: 'room',
  type: 'tray',
  path: [
    [-3, y, z],
    [3, y, z],
  ],
  width: 0.1,
  depth: 0.03,
  kinds,
  ...more,
});

/** A row of connectors on two walls that face each other, with nothing between them but routes */
const PORTS: Readonly<Record<string, Port>> = Object.fromEntries(
  [0, 1, 2, 3, 4, 5].flatMap((i) => [
    [`left:${i}`, { at: [-2 + i * 0.05, 1, 0], out: [0, 0, 1], connector: 'rj45' }],
    [`right:${i}`, { at: [2 + i * 0.05, 1, 0], out: [0, 0, 1], connector: i < 4 ? 'rj45' : 'sma' }],
  ])
);

export function room(links: readonly Link[], routes: readonly CableRoute[], ports: Readonly<Record<string, Port>> = PORTS): CableInput {
  const layout = {
    version: 1,
    station: 'test',
    rooms: [],
    racks: [],
    items: [],
    cables: links.map(([id, from, to, kind]) => ({ id, from, to, kind, carries: '' })),
    outside: {},
    spots: [],
    routes,
  } as unknown as SiteLayout & { routes: readonly CableRoute[] };

  return {
    layout,
    placement: {
      port: (ref): ResolvedPort | undefined => (ports[ref] ? { ...ports[ref], gender: 'socket' } : undefined),
      place: (part, at) => (Object.keys(ports).some((p) => partOf(p) === part) ? at : undefined),
      bodies: [],
    },
    fittings: { outlets: {}, wallSockets: {}, exits: [] },
  };
}
