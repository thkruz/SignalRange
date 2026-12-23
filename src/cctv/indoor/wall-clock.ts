import { type Object3D, Quaternion, Vector3 } from 'three';
import { isMesh } from '../scene/load-model';

const AXIS = new Vector3(0, 0, 1);
const TURN = new Quaternion();
const DAY_S = 86_400;

/** How far each hand has turned from twelve, in turns. The second hand steps, the others creep. */
export function handTurns(clockMs: number): Record<'hours' | 'minute' | 'second', number> {
  const s = Math.floor(clockMs / 1000) % DAY_S;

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

/** The hands of the clock on the wall, which all turn round their own origin */
export class WallClock {
  private readonly hands_: { node: Object3D; rest: Quaternion; from: number; kind: keyof ReturnType<typeof handTurns> }[] = [];

  /** Takes the hands out of the model and into the room */
  add(node: Object3D, room: Object3D): void {
    const kind = /_(hours|minute|second)_hand$/u.exec(node.name)?.[1] as 'hours' | 'minute' | 'second' | undefined;
    if (!kind) throw new Error(`${node.name} is not a hand of a clock`);
    room.attach(node);
    this.hands_.push({ node, rest: node.quaternion.clone(), from: restingTurn(node), kind });
  }

  set(clockMs: number): void {
    const turns = handTurns(clockMs);
    for (const { node, rest, from, kind } of this.hands_) node.quaternion.copy(rest).multiply(TURN.setFromAxisAngle(AXIS, (from - turns[kind]) * 2 * Math.PI));
  }
}
