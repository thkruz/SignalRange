import { add, turned, turnOf } from '../layout/pose';
import type { CableLink, SiteLayout, Vec3 } from '../layout/site-layout';
import { CABLE_SPECS } from './cable-kinds';
import { naturalPlan } from './natural';
import { along, bendThrough, dist, type P, tightestBend } from './path';
import type { ResolvedPort } from './ports';
import { arc, LEAVES_M } from './quick-form';
import type { CableEnd, CableInput, CablePlan, CableRouter, RoutedRun } from './route-cables';
import { type Body, enters } from './space';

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

/** Longest way, meters, over which a cable is a jumper that lies in one curve */
const JUMPER = 1.5;
/** Curves to try, meters: how far it goes straight out of its plugs, and how far it is pulled aside */
const CURVES: readonly (readonly [leaves: number, aside: number])[] = [0.02, -0.02, 0, 0.07, -0.07, 0.11, -0.11, 0.16, -0.16].flatMap((aside) =>
  [LEAVES_M, 0.14, 0.05].map((leaves) => [leaves, aside] as const)
);
/** Turns to try when no curve fits, by plug: the side it goes to when it has to come back past what it is plugged into, or on without a turn */
const TURNS = [1, -1, 0].flatMap((a) => [1, -1, 0].map((b) => [a, b] as const)).filter(([a, b]) => a || b);
/** How far it goes out of the plug before such a turn, and how far to the side, in bend radii */
const [OUT, OVER] = [1.7, 3.4];
/** With such turns it may also have to go round a thing in the middle: how far aside, mm */
const AROUND = [0, 80, -80, 160, -160, 240, -240, 320, -320];
/** It passes the thing in one point of the way, or beside its whole length: where on the way, from 0 to 1 */
const PASSES: readonly (readonly number[])[] = [[0.5], [0.3, 0.7], [0.2, 0.55], [0.45, 0.8], [0.15, 0.85]];
/** Wider than the cable needs: at rest it bends a little more at its plugs than the curve does. The last is what it can take. */
const WIDER = [1.6, 1.3, 1];
/** So near to its plug a cable touches the thing it is plugged into, mm */
const AT_PLUG = 25;

/** Where a cable needs room in front of its plug, mm */
const IN_FRONT = [25, 60];
/** Both plugs so close over a thing are on it, mm */
const ON_IT = 150;

const mm = ([x, y, z]: Vec3): P => [x * 1000, y * 1000, z * 1000];

/** Whether a point is over a body and not past its edge */
const isOver = ({ low, high }: Body, p: P): boolean => p[0] > low[0] && p[0] < high[0] && p[2] > low[2] && p[2] < high[2];

/** One curve from plug to plug, if there is room for it, with no bend tighter than `wider` times what the cable can take */
function curveOf(cable: RoutedRun, bodies: readonly Body[], wider: number, on?: Body): readonly Vec3[] | undefined {
  const [run] = cable.runs;
  const [a, b] = run?.ends ?? [];
  if (cable.runs.length !== 1 || !b) {
    return undefined;
  }
  const [dx, dz] = [b.at[0] - a.at[0], b.at[2] - a.at[2]];
  const far = Math.hypot(dx, dz);
  if (far > JUMPER || far < 0.01) {
    return undefined;
  }
  const bend = CABLE_SPECS[cable.kind].bend * wider;
  const fits = (line: readonly P[]): boolean => {
    const last = line.length - 1;
    const isAway = line.map((p) => dist(p, line[0]) > AT_PLUG && dist(p, line[last]) > AT_PLUG);

    return (
      tightestBend(line) > bend &&
      (!on || line.every((p) => isOver(on, p))) &&
      bodies.every((body) => line.every((p, i) => !i || !isAway[i] || !enters(body, line[i - 1], p, cable.radiusM * 1000)))
    );
  };
  for (const [leaves, aside] of CURVES) {
    const points = arc(a, b, 41, leaves, [(-dz / far) * aside, 0, (dx / far) * aside]);
    if (fits(points.map(mm))) {
      return points;
    }
  }
  const round = ({ at, out }: CableEnd, side: number): P[] => {
    const start = mm(at);
    const turn = along(start, out, OUT * bend);

    return side ? [start, turn, along(turn, [-out[2], 0, out[0]], side * OVER * bend)] : [start, turn];
  };
  const between = (t: number): P => [(a.at[0] + dx * t) * 1000, Math.min(a.at[1], b.at[1]) * 1000, (a.at[2] + dz * t) * 1000];
  const ways = [[], ...PASSES.flatMap((pass) => AROUND.filter((way) => way).map((way) => pass.map((t) => along(between(t), [-dz / far, 0, dx / far], way))))];
  for (const via of ways) {
    const [line] = TURNS.map(([p, q]) =>
      bendThrough(
        [...round(a, p), ...via, ...round(b, q).reverse()].map((at) => ({ at, stage: 0 })),
        bend * 1.1
      )
    )
      .filter(({ tight, points }) => !tight.length && fits(points))
      .sort((p, q) => p.length - q.length);
    if (line) {
      return line.points.map((p): Vec3 => [p[0] / 1000, p[1] / 1000, p[2] / 1000]);
    }
  }

  return undefined;
}

/** The widest curve there is room for. Where a plug has no room in front of it, what stands there does not count. */
function jumperOf(cable: RoutedRun, bodies: readonly Body[]): readonly Vec3[] | undefined {
  const inFront = cable.runs.flatMap((r) => r.ends.flatMap(({ at, out }) => IN_FRONT.map((far) => along(mm(at), out, far))));
  const open = bodies.filter(({ low, high }) => !inFront.some((p) => p.every((v, k) => v > low[k] && v < high[k])));
  const plugs = cable.runs.flatMap((r) => r.ends.map(({ at }) => mm(at)));
  const table = bodies.find((body) => plugs.every((p) => isOver(body, p) && p[1] > body.high[1] && p[1] < body.high[1] + ON_IT));
  for (const around of open.length < bodies.length ? [bodies, open] : [bodies]) {
    // Not over the edge of what both ends lie on, if it can be helped
    for (const on of table ? [table, undefined] : [undefined]) {
      for (const wider of WIDER) {
        const points = curveOf(cable, around, wider, on);
        if (points) {
          return points;
        }
      }
    }
  }

  return undefined;
}

/** The cables between placed connectors as they lie: a jumper in one curve, others on the router's way, all resting on the bodies */
export function layPlaced(router: CableRouter, input: CableInput): CablePlan {
  const plan = router.route(input);
  const cables = plan.cables.map((c) => {
    const points = c.lanes.length ? undefined : jumperOf(c, input.placement.bodies);

    return points ? { ...c, points, runs: [{ ...c.runs[0], points }] } : c;
  });

  return naturalPlan({ ...plan, cables }, input);
}
