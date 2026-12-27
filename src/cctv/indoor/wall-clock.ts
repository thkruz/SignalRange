import { type Object3D, Quaternion, Vector3 } from 'three';
import { isMesh } from '../scene/load-model';

const AXIS = new Vector3(0, 0, 1);
const TURN = new Quaternion();
const DAY_S = 86_400;

/** The clocks of `world-clocks`, from left to right, as their plates say. The mission clock is UTC, so the first needs no zone. */
const inZone = (timeZone: string): Intl.DateTimeFormat => new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const ZONES = [undefined, inZone('America/New_York'), inZone('Europe/Dublin')] as const;

type HandKind = 'hours' | 'minute' | 'second';

/** Seconds since midnight on a clock in that zone, daylight saving time included */
function secondsIn(zone: Intl.DateTimeFormat, clockMs: number): number {
  const [h, m, s] = zone.format(clockMs).split(':').map(Number);

  return h * 3600 + m * 60 + s;
}

/** Which hand of a clock a node is, by its name: `wall_clock_hours_hand`, or `hour-2` for the second of the three clocks */
export function handOf(name: string): { kind: HandKind; zone?: Intl.DateTimeFormat } | undefined {
  const single = /_(hours|minute|second)_hand$/u.exec(name)?.[1];
  if (single) return { kind: single as HandKind };
  const [, kind, clock] = /^(hour|minute)-([1-3])$/u.exec(name) ?? [];

  return kind ? { kind: kind === 'hour' ? 'hours' : 'minute', zone: ZONES[Number(clock) - 1] } : undefined;
}

/** How far each hand has turned from twelve, in turns. The second hand steps, the others creep. */
export function handTurns(clockMs: number, zone?: Intl.DateTimeFormat): Record<HandKind, number> {
  const s = zone ? secondsIn(zone, clockMs) : Math.floor(clockMs / 1000) % DAY_S;

  return { hours: (s % 43_200) / 43_200, minute: (s % 3600) / 3600, second: (s % 60) / 60 };
}

/** Where a hand points in the model, in turns from twelve: the middle of the end farthest from its pivot */
function restingTurn(hand: Object3D): number {
  const ends: Vector3[] = [];
  hand.traverse((o) => {
    if (!isMesh(o)) return;
    const at = o.geometry.getAttribute('position');
    for (let i = 0; i < at.count; i++) ends.push(new Vector3(at.getX(i), at.getY(i), 0));
  });
  const reach = Math.max(0, ...ends.map((v) => v.length()));
  const tip = ends.filter((v) => v.length() > reach * 0.95).reduce((sum, v) => sum.add(v), new Vector3());

  return Math.atan2(tip.x, tip.y) / (2 * Math.PI);
}

/** The hands of the clocks on the walls, which all turn round their own origin */
export class WallClock {
  private readonly hands_: { node: Object3D; rest: Quaternion; from: number; kind: HandKind; zone?: Intl.DateTimeFormat }[] = [];

  /** Takes the hands out of the model and into the room */
  add(node: Object3D, room: Object3D): void {
    const hand = handOf(node.name);
    if (!hand) throw new Error(`${node.name} is not a hand of a clock`);
    room.attach(node);
    this.hands_.push({ node, rest: node.quaternion.clone(), from: restingTurn(node), ...hand });
  }

  set(clockMs: number): void {
    const shown = new Map(ZONES.map((zone) => [zone, handTurns(clockMs, zone)] as const));
    for (const { node, rest, from, kind, zone } of this.hands_)
      node.quaternion.copy(rest).multiply(TURN.setFromAxisAngle(AXIS, (from - (shown.get(zone)?.[kind] ?? 0)) * 2 * Math.PI));
  }
}
