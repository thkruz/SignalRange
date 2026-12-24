import type { Spot, Vec3 } from '@app/site3d/layout/site-layout';
import { type PerspectiveCamera, Vector3 } from 'three';
import { ROOM_DOOR, SITE } from './room-plan';
import { SPOTS } from './spots';

const FOV = 54;
/** How far up and down a head goes, radians */
export const MAX_PITCH = 1.25;
const SECONDS = 0.9;
const STRAIGHT = Math.PI;

const nearestTurn = (from: number, to: number): number => from + ((((to - from + STRAIGHT) % (2 * STRAIGHT)) + 2 * STRAIGHT) % (2 * STRAIGHT)) - STRAIGHT;
/** How the player looks when they arrive at a spot */
export const facing = ({ eye, look }: Spot): Aim => {
  const [x, y, z] = look.map((v, i) => v - eye[i]);

  return { yaw: Math.atan2(-x, -z), pitch: Math.atan2(y, Math.hypot(x, z)) };
};

/** Which way somebody looks, radians: to the left, and up */
export interface Aim {
  readonly yaw: number;
  readonly pitch: number;
}

interface Place {
  x: number;
  z: number;
}
const isBehindRacks = ({ x, z }: Place): boolean => x > 0 && z < -1;

/** Where the way from one place to another bends, so that nobody walks through a wall or a rack */
function corners(from: Place, to: Place): readonly Vec3[] {
  const isThroughDoor = from.x < ROOM_DOOR.x !== to.x < ROOM_DOOR.x;
  if (isBehindRacks(from) && isBehindRacks(to)) return [];

  return [
    ...(isBehindRacks(from) ? [...SITE.rooms.roundRacks].reverse() : []),
    ...(isThroughDoor ? [[ROOM_DOOR.x, 1.62, ROOM_DOOR.z] as const] : []),
    ...(isBehindRacks(to) ? SITE.rooms.roundRacks : []),
  ];
}

/** The bends on the way from one point to another; none when it is straight */
export const wayTo = (from: Vec3, to: Vec3): readonly Vec3[] => corners({ x: from[0], z: from[2] }, { x: to[0], z: to[2] });

/** Somebody walking through the rooms: stands at a spot, looks around, and goes to the next one through the door */
export class Walk {
  yaw = 0;
  pitch = 0;
  readonly position = new Vector3();
  private spot_ = SPOTS[0];
  private path_: Vector3[] = [];
  private turn_: { yaw: [number, number]; pitch: [number, number] } | null = null;
  private progress_ = 1;

  constructor() {
    this.go(SPOTS[0].id, true);
  }

  get spot(): Spot {
    return this.spot_;
  }

  get isWalking(): boolean {
    return this.progress_ < 1;
  }

  /** How the player looks when they arrive, unless they turn on the way */
  get aim(): Aim {
    const turn = this.isWalking ? this.turn_ : null;

    return turn ? { yaw: turn.yaw[1], pitch: turn.pitch[1] } : { yaw: this.yaw, pitch: this.pitch };
  }

  /**
   * False when there is no such spot. `isStill` skips the walk, for people whom moving pictures make ill. `aim` is for a
   * way back; with 'keep' only the feet move, and the head stays with the player.
   */
  go(id: string, isStill = false, aim?: Aim | 'keep'): boolean {
    const spot = SPOTS.find((s) => s.id === id);
    if (!spot) return false;
    const { yaw, pitch } = aim === 'keep' ? this : (aim ?? facing(spot));
    const target = new Vector3(...spot.eye);
    if (isStill) {
      this.position.copy(target);
      Object.assign(this, { yaw, pitch });
      this.progress_ = 1;
    } else {
      this.path_ = [this.position.clone(), ...corners(this.position, target).map((p) => new Vector3(...p)), target];
      this.turn_ = aim === 'keep' ? null : { yaw: [this.yaw, nearestTurn(this.yaw, yaw)], pitch: [this.pitch, pitch] };
      this.progress_ = 0;
    }
    this.spot_ = spot;

    return true;
  }

  /** The next spot, or the one before with -1 */
  step(by: 1 | -1, isStill = false): void {
    const at = SPOTS.indexOf(this.spot_);
    this.go(SPOTS[(at + by + SPOTS.length) % SPOTS.length].id, isStill);
  }

  /** Radians to the left and up. Not while the walk itself turns the head. */
  look(yaw: number, pitch: number): void {
    if (this.isWalking && this.turn_) return;
    this.yaw += yaw;
    this.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, this.pitch + pitch));
  }

  tick(dt: number): void {
    if (!this.isWalking) return;
    const legs = this.path_.slice(1).map((p, i) => p.distanceTo(this.path_[i]));
    const length = legs.reduce((a, b) => a + b, 0);
    this.progress_ = Math.min(1, this.progress_ + dt / (SECONDS + length * 0.12));
    const eased = this.progress_ * this.progress_ * (3 - 2 * this.progress_);
    if (this.turn_) {
      const { yaw, pitch } = this.turn_;
      this.yaw = yaw[0] + (yaw[1] - yaw[0]) * eased;
      this.pitch = pitch[0] + (pitch[1] - pitch[0]) * eased;
    }
    let along = eased * length;
    let leg = 0;
    while (leg < legs.length - 1 && along > legs[leg]) along -= legs[leg++];
    this.position.lerpVectors(this.path_[leg], this.path_[leg + 1], legs[leg] ? Math.min(1, along / legs[leg]) : 1);
  }

  apply(camera: PerspectiveCamera): void {
    camera.fov = FOV;
    camera.position.copy(this.position);
    camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }
}
