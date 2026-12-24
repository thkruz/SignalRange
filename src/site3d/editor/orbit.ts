import { type PerspectiveCamera, Vector3 } from 'three';

const LIMIT = 1.45;

/** A camera that circles a point: drag to turn, drag sideways to shift, wheel to come nearer */
export class OrbitView {
  readonly target = new Vector3(1.3, 1.1, 0);
  private yaw_ = -0.9;
  private pitch_ = 0.25;
  private distance_ = 3.6;

  constructor(readonly camera: PerspectiveCamera) {}

  /** Looks from `eye` at `look`: a spot of the layout */
  go(eye: readonly [number, number, number], look: readonly [number, number, number]): void {
    this.target.set(...look);
    const away = new Vector3(...eye).sub(this.target);
    this.distance_ = away.length();
    this.yaw_ = Math.atan2(away.x, away.z);
    this.pitch_ = Math.asin(away.y / this.distance_);
  }

  /** Comes to look at a point from where it is, not farther than `near` */
  focus(at: readonly [number, number, number], near = 1.1): void {
    this.target.set(...at);
    this.distance_ = Math.min(this.distance_, near);
  }

  turn(dx: number, dy: number): void {
    this.yaw_ -= dx * 0.006;
    this.pitch_ = Math.min(LIMIT, Math.max(-LIMIT, this.pitch_ + dy * 0.006));
  }

  shift(dx: number, dy: number): void {
    const scale = this.distance_ * 0.0012;
    const right = new Vector3(Math.cos(this.yaw_), 0, -Math.sin(this.yaw_));
    this.target.addScaledVector(right, -dx * scale);
    this.target.y += dy * scale;
  }

  zoom(by: number): void {
    this.distance_ = Math.min(14, Math.max(0.25, this.distance_ * Math.exp(by * 0.001)));
  }

  /** The level way to the right and away from the eye, as steps along one axis each */
  axes(): { right: [number, number, number]; away: [number, number, number] } {
    const quarter = Math.round(this.yaw_ / (Math.PI / 2));
    const [s, c] = [Math.round(Math.sin((quarter * Math.PI) / 2)), Math.round(Math.cos((quarter * Math.PI) / 2))];

    return { right: [c, 0, -s], away: [-s, 0, -c] };
  }

  apply(): void {
    const level = Math.cos(this.pitch_) * this.distance_;
    this.camera.position.set(this.target.x + Math.sin(this.yaw_) * level, this.target.y + Math.sin(this.pitch_) * this.distance_, this.target.z + Math.cos(this.yaw_) * level);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }
}
