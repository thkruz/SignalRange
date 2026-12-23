import type { Spot, Vec3 } from '@app/site3d/layout/site-layout';
import { type PerspectiveCamera, Vector3 } from 'three';
import { ROOM_DOOR } from './room-plan';
import { SPOTS } from './spots';

const FOV = 54;
const MAX_PITCH = 1.25;
const SECONDS = 0.9;
const STRAIGHT = Math.PI;

const nearestTurn = (from: number, to: number): number => from + ((((to - from + STRAIGHT) % (2 * STRAIGHT)) + 2 * STRAIGHT) % (2 * STRAIGHT)) - STRAIGHT;
const facing = ({ eye, look }: Spot): { yaw: number; pitch: number } => {
  const [x, y, z] = look.map((v, i) => v - eye[i]);

  return { yaw: Math.atan2(-x, -z), pitch: Math.atan2(y, Math.hypot(x, z)) };
};

/** The way round the east end of the racks, from the front to the back */
const ROUND_THE_RACKS: readonly Vec3[] = [
  [2.95, 1.62, 0.95],
  [2.95, 1.6, -1.3],
];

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
    ...(isBehindRacks(from) ? [...ROUND_THE_RACKS].reverse() : []),
    ...(isThroughDoor ? [[ROOM_DOOR.x, 1.62, ROOM_DOOR.z] as const] : []),
    ...(isBehindRacks(to) ? ROUND_THE_RACKS : []),
  ];
}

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

  /** False when there is no such spot. `isStill` skips the walk, for people whom moving pictures make ill. */
  go(id: string, isStill = false): boolean {
    const spot = SPOTS.find((s) => s.id === id);
    if (!spot) return false;
    const aim = facing(spot);
    const target = new Vector3(...spot.eye);
    if (isStill) {
      this.position.copy(target);
      Object.assign(this, aim);
      this.progress_ = 1;
    } else {
      this.path_ = [this.position.clone(), ...corners(this.position, target).map((p) => new Vector3(...p)), target];
      this.turn_ = { yaw: [this.yaw, nearestTurn(this.yaw, aim.yaw)], pitch: [this.pitch, aim.pitch] };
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

  /** Radians to the left and up */
  look(yaw: number, pitch: number): void {
    if (this.isWalking) return;
    this.yaw += yaw;
    this.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, this.pitch + pitch));
  }

  tick(dt: number): void {
    if (!this.isWalking || !this.turn_) return;
    const legs = this.path_.slice(1).map((p, i) => p.distanceTo(this.path_[i]));
    const length = legs.reduce((a, b) => a + b, 0);
    this.progress_ = Math.min(1, this.progress_ + dt / (SECONDS + length * 0.12));
    const eased = this.progress_ * this.progress_ * (3 - 2 * this.progress_);
    const { yaw, pitch } = this.turn_;
    this.yaw = yaw[0] + (yaw[1] - yaw[0]) * eased;
    this.pitch = pitch[0] + (pitch[1] - pitch[0]) * eased;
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
