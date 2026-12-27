import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';

const COUNT = 9;
/** Seconds between one flock and the next, and how long it takes to cross */
const EVERY_S = 75;
const CROSSING_S = 26;
const UP = new Vector3(0, 1, 0);

/** Body along z with two wings along x; the shader beats the wings */
function birdShape(): BufferGeometry {
  const [nose, tail, left, right, tipL, tipR] = [
    [0, 0, -0.24],
    [0, 0, 0.26],
    [-0.05, 0.02, 0],
    [0.05, 0.02, 0],
    [-0.56, 0.02, 0.12],
    [0.56, 0.02, 0.12],
  ];
  const [backL, backR] = [
    [-0.05, 0.02, 0.13],
    [0.05, 0.02, 0.13],
  ];
  const shape = new BufferGeometry();
  shape.setAttribute('position', new BufferAttribute(new Float32Array([nose, left, tail, nose, tail, right, left, tipL, backL, right, backR, tipR].flat()), 3));

  return shape;
}

/** Now and then a few birds cross behind the antennas. By day in fair weather only. */
export class Birds {
  readonly object: InstancedMesh<BufferGeometry, MeshBasicMaterial>;
  private readonly beat_ = { value: 0 };
  private readonly spot_ = new Matrix4();
  private time_ = EVERY_S * 0.8;
  private areOut_ = false;

  constructor() {
    const material = new MeshBasicMaterial({ color: 0x15171a, side: DoubleSide });
    material.onBeforeCompile = (s) => {
      s.uniforms.beat = this.beat_;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float beat;')
        // Some beats, then a glide
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float own=float(gl_InstanceID)*1.7; float glide=smoothstep(-.2,.4,sin(beat*.9+own));
          transformed.y+=abs(position.x)*mix(.28,sin(beat*(17.+fract(own)*3.)+own)*.8,glide);`
        );
    };
    this.object = new InstancedMesh(birdShape(), material, COUNT);
    this.object.instanceMatrix.setUsage(DynamicDrawUsage);
    this.object.frustumCulled = false;
    this.object.visible = false;
  }

  /** `light` is how bright the sky is, 0 to 1 */
  set(areOut: boolean, light: number): void {
    this.areOut_ = areOut;
    this.object.material.color.setRGB(0.05, 0.055, 0.065).multiplyScalar(0.4 + light);
  }

  tick(dt: number): void {
    this.time_ += dt;
    this.beat_.value = this.time_ % 1000;
    const flock = Math.floor(this.time_ / EVERY_S);
    const t = (this.time_ % EVERY_S) / CROSSING_S;
    this.object.visible = this.areOut_ && t < 1;
    if (!this.object.visible) return;
    const own = (n: number): number => {
      const v = Math.sin((flock * 17 + n) * 91.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const heading = own(0) * Math.PI * 2;
    const count = 2 + Math.floor(own(1) * (COUNT - 1));
    const along = new Vector3(Math.sin(heading), 0, Math.cos(heading));
    const across = new Vector3(along.z, 0, -along.x);
    const middle = across
      .clone()
      .multiplyScalar(own(2) * 90 - 45)
      .addScaledVector(along, (t - 0.5) * 320);
    const turn = new Quaternion();
    for (let i = 0; i < COUNT; i++) {
      const sway = Math.sin(this.time_ * 0.7 + i * 2.1);
      const at = middle
        .clone()
        .addScaledVector(along, -i * 2.6 - own(i + 3) * 4)
        .addScaledVector(across, (i % 2 ? 1 : -1) * (i * 1.3 + own(i + 20) * 3) + sway * 0.8)
        .setY(22 + own(2) * 16 + own(i + 40) * 4 + sway * 0.6);
      turn.setFromAxisAngle(UP, heading + Math.PI + sway * 0.12);
      const size = i < count ? 1.15 : 0;
      this.object.setMatrixAt(i, this.spot_.compose(at, turn, new Vector3(size, size, size)));
    }
    this.object.instanceMatrix.needsUpdate = true;
  }
}
