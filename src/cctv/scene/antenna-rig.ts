import { MathUtils, Matrix4, type Object3D } from 'three';

/** The moving parts of an antenna. What stands still is on the ground. */
export type AntennaJoint = 'Azimuth' | 'Elevation' | 'Polarization' | 'JackBody';

interface JackGeometry {
  jackLowForward: number;
  jackLowUp: number;
  jackTopForward: number;
  jackTopUp: number;
}

/**
 * Poses one antenna model. Angles are degrees: azimuth clockwise from north, elevation above the horizon. The model
 * faces north (-Z) at azimuth 0. The jackscrew is solved from the elevation, so it always meets the hub.
 */
export class AntennaRig {
  private readonly azimuth_: Object3D;
  private readonly elevation_: Object3D;
  private readonly polarization_: Object3D;
  private readonly jackBody_: Object3D | undefined;
  private readonly jackScrew_: Object3D | undefined;
  private readonly rest_: { length: number; angle: number } | null = null;
  private readonly unposed_ = new Map<Object3D, Matrix4>();

  constructor(model: Object3D) {
    const joint = (name: string): Object3D => {
      const node = model.getObjectByName(name);
      if (!node) throw new Error(`Antenna model has no joint named ${name}`);
      return node;
    };
    this.azimuth_ = joint('Azimuth');
    this.elevation_ = joint('Elevation');
    this.polarization_ = joint('Polarization');
    // The small tracker drives elevation with a gear, so it has no jack
    this.jackBody_ = model.getObjectByName('JackBody');
    if (this.jackBody_) {
      this.jackScrew_ = joint('JackScrew');
      this.rest_ = this.solveJack_(this.jackBody_, 0);
    }
    model.updateMatrixWorld(true);
    for (const o of [this.azimuth_, this.elevation_, this.polarization_, this.jackBody_]) if (o) this.unposed_.set(o, o.matrixWorld.clone().invert());
  }

  /** Moves a point given for the antenna at azimuth 0, elevation 0 to where that joint carries it now */
  carry(joint: AntennaJoint, out: Matrix4): Matrix4 {
    const node = { Azimuth: this.azimuth_, Elevation: this.elevation_, Polarization: this.polarization_, JackBody: this.jackBody_ }[joint];
    const unposed = node && this.unposed_.get(node);
    if (!unposed) return out.identity();
    node.updateWorldMatrix(true, false);

    return out.multiplyMatrices(node.matrixWorld, unposed);
  }

  /** Fixes something to the part that turns, or to the part that also tips; it is built for the antenna at azimuth 0, elevation 0 */
  addTo(joint: 'Azimuth' | 'Elevation', object: Object3D): void {
    const node = joint === 'Azimuth' ? this.azimuth_ : this.elevation_;
    const unposed = this.unposed_.get(node);
    if (unposed) object.applyMatrix4(unposed);
    node.add(object);
  }

  setPose(azimuthDeg: number, elevationDeg: number, polarizationDeg: number): void {
    const el = MathUtils.degToRad(elevationDeg);
    this.azimuth_.rotation.y = -MathUtils.degToRad(azimuthDeg);
    this.elevation_.rotation.x = el;
    this.polarization_.rotation.z = MathUtils.degToRad(polarizationDeg);
    if (!this.jackBody_ || !this.jackScrew_ || !this.rest_) return;
    const { length, angle } = this.solveJack_(this.jackBody_, el);
    this.jackBody_.rotation.x = angle - this.rest_.angle;
    const slide = length - this.rest_.length;
    this.jackScrew_.position.set(0, Math.sin(this.rest_.angle) * slide, -Math.cos(this.rest_.angle) * slide);
  }

  /** Jack length and tilt in the elevation plane, for one elevation in radians */
  private solveJack_(jackBody: Object3D, el: number): { length: number; angle: number } {
    const { jackLowForward, jackLowUp, jackTopForward, jackTopUp } = jackBody.userData as JackGeometry;
    const forward = jackTopForward * Math.cos(el) - jackTopUp * Math.sin(el) - jackLowForward;
    const up = jackTopForward * Math.sin(el) + jackTopUp * Math.cos(el) - jackLowUp;

    return { length: Math.hypot(forward, up), angle: Math.atan2(up, forward) };
  }
}
