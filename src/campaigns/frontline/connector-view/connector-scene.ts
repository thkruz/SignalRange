/**
 * @file connector-scene - Draws one connector as a macro photograph
 * @description Loaded on demand. The picture is built up over several frames: each pass moves the lamp, the sky and
 * the lens a little, which gives soft shadows, shaded corners and a shallow focus, then it stands still and costs
 * nothing. It has a WebGL context of its own (the site's is private to its stage), given back on dispose.
 */

import { acceptsSlowGraphics, isUsable } from '@app/graphics/graphics-check';
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { ConnectorCondition, ConnectorType } from './connector-condition';
import { connectorMaterials, crustMaterial, type Finish, waterMaterial } from './connector-materials';
import { type ConnectorModel, makeConnector } from './connector-models';
import type { Kit } from './connector-shapes';
import { block, plate, roundedRect } from './connector-shapes';
import { beadsOn, crustOn } from './connector-wear';

/** `found`: as it sits on the equipment. `faces`: taken apart, both mating faces to the front */
export type ConnectorPose = 'found' | 'faces';

const PASSES = 72;
const PASSES_A_FRAME = 4;
const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

const ADD = { uniforms: { t: { value: null } }, vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=vec4(position.xy,0.,1.); }' };

/** A studio for the reflections: a wide soft lamp above, a strip on each side, dark elsewhere */
function studio(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const room = new THREE.Scene();
  room.background = new THREE.Color(0x15181b);
  const lamp = (color: number, power: number, at: THREE.Vector3, w: number, h: number): void => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.copy(at);
    m.lookAt(0, 0, 0);
    room.add(m);
  };
  lamp(0xfff1dc, 9, v(-3, 6, 3), 5, 3.4);
  lamp(0xdce9ff, 7, v(7, 1.5, 1.5), 1.1, 6);
  lamp(0xffe6c8, 5, v(-7, 1, 2), 0.9, 6);
  lamp(0xe6eeff, 1.5, v(1.5, 3.5, 8), 9, 4.5);
  lamp(0xf0ece2, 0.75, v(0, -2.6, 7), 11, 4.5);
  lamp(0xb8c4d0, 0.35, v(0, 2, -8), 14, 5);
  lamp(0x4a4f45, 0.5, v(0, -6, 0), 14, 14);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0.015);
  pmrem.dispose();
  room.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });

  return target;
}

/** Print on the equipment */
function print(text: string, dark: boolean): THREE.Mesh | null {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const g = canvas.getContext('2d');
  if (!g || !text) {
    return null;
  }
  g.fillStyle = dark ? '#23272a' : '#d8dad4';
  g.font = '700 66px "Segoe UI", Arial, sans-serif';
  g.fillText(text, 6, 62);
  g.font = '600 27px "Segoe UI", Arial, sans-serif';
  g.fillText('KRUCZEK LABS', 8, 108);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  return new THREE.Mesh(new THREE.PlaneGeometry(1, 0.25), new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }));
}

export class ConnectorScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer_: THREE.WebGLRenderer;
  private readonly env_: THREE.WebGLRenderTarget;
  private readonly camera_ = new THREE.PerspectiveCamera(24, 1.5, 0.5, 200);
  private readonly pass_ = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
  private readonly sum_: THREE.WebGLRenderTarget;
  private readonly adder_: FullScreenQuad;
  private readonly developer_: FullScreenQuad;
  private readonly lamp_ = new THREE.SpotLight(0xfff0dc, 1, 0, 0.5, 0.6, 0);
  private readonly sky_ = new THREE.DirectionalLight(0xdfe8f2, 1);
  private scene_ = new THREE.Scene();
  private type_: ConnectorType = 'data-plug';
  private condition_: ConnectorCondition | null = null;
  private pose_: ConnectorPose = 'faces';
  private size_ = 1;
  private readonly focus_ = v(0, 0, 0);
  /** Angle around, angle up, distance */
  private eye_ = [0, 0, 10];
  private turn_ = [0, 0];
  private done_ = 0;
  private frame_ = 0;

  private constructor(renderer: THREE.WebGLRenderer) {
    this.renderer_ = renderer;
    this.canvas = renderer.domElement;
    this.env_ = studio(renderer);
    const float = renderer.extensions.has('EXT_float_blend') && renderer.extensions.has('EXT_color_buffer_float');
    this.sum_ = new THREE.WebGLRenderTarget(4, 4, {
      type: float ? THREE.FloatType : THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    this.adder_ = new FullScreenQuad(
      new THREE.ShaderMaterial({
        ...ADD,
        uniforms: { t: { value: this.pass_.texture } },
        // A glint brighter than this would leave a speck that never averages out
        fragmentShader: 'varying vec2 u; uniform sampler2D t; void main(){ gl_FragColor=vec4(min(texture2D(t,u).rgb,vec3(14.)),1.); }',
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        depthTest: false,
        depthWrite: false,
      })
    );
    this.developer_ = new FullScreenQuad(
      new THREE.ShaderMaterial({
        ...ADD,
        uniforms: { t: { value: this.sum_.texture } },
        fragmentShader: `varying vec2 u; uniform sampler2D t;
          void main(){ vec4 s=texture2D(t,u); vec3 c=s.rgb/max(s.a,1.); vec2 d=u-.5; c*=1.-.75*dot(d,d);
            gl_FragColor=vec4(c,1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        depthTest: false,
        depthWrite: false,
      })
    );
    this.lamp_.castShadow = this.sky_.castShadow = true;
    this.lamp_.shadow.mapSize.set(2048, 2048);
    this.sky_.shadow.mapSize.set(1024, 1024);
  }

  /** Null without real 3D hardware, unless the player chose slow 3D */
  static create(): ConnectorScene | null {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: !acceptsSlowGraphics() });
    if (!isUsable(context)) {
      return null;
    }
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.6;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);

    return new ConnectorScene(renderer);
  }

  async show(type: ConnectorType, condition: ConnectorCondition, pose: ConnectorPose): Promise<void> {
    this.type_ = type;
    this.condition_ = condition;
    this.pose_ = pose;
    this.turn_ = [0, 0];
    this.build_();
    this.renderer_.setRenderTarget(this.pass_);
    const ready = this.renderer_.compileAsync(this.scene_, this.camera_);
    this.renderer_.setRenderTarget(null);
    await ready;
    this.restart_();
  }

  setPose(pose: ConnectorPose): void {
    if (pose !== this.pose_) {
      this.pose_ = pose;
      this.turn_ = [0, 0];
      this.build_();
      this.restart_();
    }
  }

  /** Turn the view by radians: around, and up */
  turn(around: number, up: number): void {
    this.turn_[0] = THREE.MathUtils.clamp(this.turn_[0] + around, -1.25, 1.25);
    this.turn_[1] = THREE.MathUtils.clamp(this.turn_[1] + up, -0.3 - 0.1, 0.8);
    this.restart_();
  }

  resize(width: number, height: number): void {
    const ratio = Math.min(2, Math.max(1.25, window.devicePixelRatio || 1));
    this.renderer_.setPixelRatio(ratio);
    this.renderer_.setSize(width, height, false);
    this.pass_.setSize(Math.round(width * ratio), Math.round(height * ratio));
    this.sum_.setSize(Math.round(width * ratio), Math.round(height * ratio));
    this.camera_.aspect = width / height;
    this.restart_();
  }

  /** True when the picture is finished (for checks) */
  isStill(): boolean {
    return this.done_ >= PASSES;
  }

  dispose(): void {
    cancelAnimationFrame(this.frame_);
    this.done_ = PASSES;
    this.clear_();
    this.lamp_.dispose();
    this.sky_.dispose();
    for (const quad of [this.adder_, this.developer_]) {
      quad.material.dispose();
      quad.dispose();
    }
    this.pass_.dispose();
    this.sum_.dispose();
    this.env_.dispose();
    this.renderer_.dispose();
    this.renderer_.forceContextLoss();
    this.canvas.remove();
  }

  // ------------------------------------------------------------------ the set

  private clear_(): void {
    this.scene_.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) {
        return;
      }
      o.geometry.dispose();
      const m = o.material as THREE.MeshStandardMaterial;
      m.map?.dispose();
      m.dispose();
      if (o instanceof THREE.InstancedMesh) {
        o.dispose();
      }
    });
    this.scene_ = new THREE.Scene();
  }

  private build_(): void {
    const c = this.condition_;
    if (!c) {
      return;
    }
    this.clear_();
    const model = makeConnector(this.type_, c);
    const materials = connectorMaterials(c);
    const s = model.size;
    this.size_ = s;
    const scene = this.scene_;
    scene.environment = this.env_.texture;
    scene.environmentIntensity = 0.62;
    const back = new THREE.Color(0x1b1f1f);
    scene.background = back;
    scene.fog = new THREE.Fog(back, s * 14, s * 34);

    const crust = c.corrosion ? crustMaterial() : null;
    const water = c.moisture ? waterMaterial() : null;
    const body = (kit: Kit, seed: number): THREE.Group => {
      const group = kit.group(materials);
      const surface = crust || water ? kit.surface() : null;
      if (surface && crust) {
        group.add(crustOn(surface, c.corrosion, s, crust, seed));
      }
      if (surface && water) {
        group.add(beadsOn(surface, c.moisture, s, water, seed + 1));
      }
      surface?.dispose();

      return group;
    };

    const floor = -(model.device.h / 2 + 0.15 * s);
    const device = body(model.socket, 11);
    this.house_(device, model, materials, floor);
    device.rotation.y = this.pose_ === 'faces' && model.device.w ? 0.1 : 0;
    scene.add(device);

    const plug = body(model.plug, 23);
    if (model.nut) {
      const nut = body(model.nut, 37);
      nut.position.z = c.looseNut ? -0.36 : 0;
      plug.add(nut);
    }
    this.placePlug_(plug, model, c, floor);
    scene.add(plug);
    this.cable_(plug, model, materials, floor);

    const table = new THREE.Mesh(new THREE.PlaneGeometry(s * 70, s * 70).rotateX(-Math.PI / 2), materials.cloth);
    table.position.y = floor;
    table.receiveShadow = true;
    scene.add(table, this.lamp_, this.lamp_.target, this.sky_, this.sky_.target);
    for (const target of [this.lamp_.target, this.sky_.target]) {
      target.position.copy(this.focus_);
    }
    scene.updateMatrixWorld();
  }

  /** The piece of equipment the socket sits in */
  private house_(device: THREE.Group, model: ConnectorModel, materials: Record<Finish, THREE.Material>, floor: number): void {
    const { w, h, d, finish, face, hole, text } = model.device;
    if (!w) {
      return;
    }
    const front = new THREE.Mesh(plate(roundedRect(w, h, 0.35), [hole], face, d, 0.07), materials[finish]);
    const feet = [-1, 1].map((s) => new THREE.Mesh(block(0.9, 0.3, 0.9, 0.1, s * (w / 2 - 0.8), floor + 0.13, face - 0.8), materials.rubber));
    for (const m of [front, ...feet]) {
      m.castShadow = m.receiveShadow = true;
      device.add(m);
    }
    const label = print(text, finish === 'whitePlastic');
    if (label) {
      const wide = model.size * 1.35;
      label.scale.set(wide, wide, 1);
      label.position.set(-w / 2 + wide / 2 + 0.3, h / 2 - wide / 8 - 0.18, face + 0.004);
      device.add(label);
    }
  }

  private placePlug_(plug: THREE.Group, model: ConnectorModel, c: ConnectorCondition, floor: number): void {
    const s = model.size;
    const face = (dir: THREE.Vector3, up: THREE.Vector3, roll = 0): void => {
      const z = dir.clone().normalize();
      const x = up.clone().cross(z).normalize();
      plug.setRotationFromMatrix(new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z));
      plug.rotateZ(roll);
    };
    const hangs = c.seat === 'out' && model.cord !== undefined;
    if (hangs && model.cord) {
      const side = model.cord.to.y < -0.5;
      if (side) {
        face(v(-0.25, -0.12, 1), v(0.06, -1, 0));
      } else {
        face(v(-0.2, -0.62, 0.78), v(0, 1, 0), 0.3);
      }
      plug.position.set(s * 1.75, -s * (side ? 0.55 : 0.7), s * 2.1);
      this.focus_.set(s * 0.8, -s * 0.05, s * 0.6);
      this.eye_ = [-0.16, 0.12, s * 14];
    } else if (this.pose_ === 'found' && c.seat !== 'out') {
      const gap = c.seat === 'partial' ? s * 0.24 : 0;
      const crooked = c.seat === 'partial' ? 0.075 : c.looseNut && model.cord ? 0.025 : 0;
      face(v(0, 0, -1), v(0, 1, 0));
      plug.position.set(0, 0, gap);
      if (!model.cord && c.seat === 'partial') {
        // A flange opens along one edge
        plug.position.set(0, 0, s * 0.1);
        plug.rotateY(-0.085);
      } else {
        plug.rotateX(crooked);
        plug.rotateY(-crooked * 0.6);
      }
      this.focus_.set(s * 0.1, -s * 0.12, s * 0.45);
      this.eye_ = [1.02, 0.24, s * 11.5];
    } else {
      const lift = 0.13;
      face(v(-0.42, lift, 1), v(0, 1, 0), model.roll);
      plug.position.set(s * 1.95, floor + model.rest + s * 0.05, s * 2.7);
      this.focus_.set(s * 1.05, floor * 0.5 + s * 0.62, s * 2);
      this.eye_ = [-0.06, 0.33, s * 11];
    }
    plug.updateMatrixWorld(true);
  }

  private cable_(plug: THREE.Group, model: ConnectorModel, materials: Record<Finish, THREE.Material>, floor: number): void {
    const { cord, size: s } = model;
    if (!cord) {
      return;
    }
    const start = plug.localToWorld(cord.from.clone());
    const dir = cord.to.clone().transformDirection(plug.matrixWorld);
    const low = floor + cord.r;
    const hangs = this.condition_?.seat === 'out';
    const points = [start.clone().addScaledVector(dir, -0.3), start.clone().addScaledVector(dir, 0.4 * s)];
    if (hangs) {
      const p = start.clone().addScaledVector(dir, 2 * s);
      points.push(p, p.clone().add(v(s * 0.4, 2.4 * s, -0.7 * s)), p.clone().add(v(s * 1.6, 6 * s, -s)), p.clone().add(v(s * 3, 12 * s, -s)));
    } else {
      const p = start.clone().addScaledVector(dir, 1.5 * s);
      p.y = Math.max(low, p.y - 0.5 * s);
      const out = this.pose_ === 'found' ? v(0.55, 0, 0.6) : v(0.85, 0, -0.35);
      const q = p.clone().addScaledVector(out, 2.4 * s);
      q.y = Math.max(low, Math.min(p.y - 1.4 * s, low + 0.5 * s));
      const r = q.clone().addScaledVector(out, 3 * s);
      r.y = low;
      points.push(p, q, r, r.clone().add(v(5 * s, 0, -1.5 * s)), r.clone().add(v(11 * s, 0, -6 * s)));
    }
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 220, cord.r, 28), materials.cable);
    mesh.castShadow = mesh.receiveShadow = true;
    this.scene_.add(mesh);
  }

  // ------------------------------------------------------------------ the photograph

  private restart_(): void {
    this.done_ = 0;
    if (!this.frame_) {
      this.frame_ = requestAnimationFrame(this.step_);
    }
  }

  private readonly step_ = (): void => {
    this.frame_ = 0;
    if (!this.condition_ || this.done_ >= PASSES) {
      return;
    }
    const r = this.renderer_;
    if (this.done_ === 0) {
      r.setRenderTarget(this.sum_);
      r.clear();
    }
    for (let k = 0; k < PASSES_A_FRAME && this.done_ < PASSES; k++) {
      this.aim_(this.done_);
      r.setRenderTarget(this.pass_);
      r.clear();
      r.render(this.scene_, this.camera_);
      r.setRenderTarget(this.sum_);
      this.adder_.render(r);
      this.done_++;
    }
    r.setRenderTarget(null);
    this.developer_.render(r);
    this.canvas.dataset.still = String(this.isStill());
    if (!this.isStill()) {
      this.frame_ = requestAnimationFrame(this.step_);
    }
  };

  /** Lens, lamp and sky for one pass: evenly spread, the same every time */
  private aim_(i: number): void {
    const s = this.size_;
    const spread = (a: number): number => (0.5 + i * a) % 1;
    const [a, b, c, d, e, f] = [0.7549, 0.5698, 0.8192, 0.671, 0.5497, 0.618].map(spread);
    const cam = this.camera_;
    const [around, up] = [this.eye_[0] + this.turn_[0], THREE.MathUtils.clamp(this.eye_[1] + this.turn_[1], 0.02, 1.35)];
    const away = this.eye_[2] * Math.max(1, 1.45 / cam.aspect);
    cam.position
      .set(Math.sin(around) * Math.cos(up), Math.sin(up), Math.cos(around) * Math.cos(up))
      .multiplyScalar(away)
      .add(this.focus_);
    cam.lookAt(this.focus_);
    const open = i === 0 ? 0 : s * 0.11 * Math.sqrt(a);
    cam.translateX(open * Math.cos(6.2832 * b)).translateY(open * Math.sin(6.2832 * b));
    cam.lookAt(this.focus_);
    const { width, height } = this.pass_;
    cam.setViewOffset(width, height, c - 0.5, d - 0.5, width, height);
    cam.near = s;
    cam.far = s * 60;
    cam.updateProjectionMatrix();

    const bulb = s * 2 * Math.sqrt(e);
    this.lamp_.position.copy(this.focus_).add(v(-s * 5.5 + bulb * Math.cos(6.2832 * f), s * 9 + bulb * 0.4 * Math.sin(12.566 * f), s * 7.5 + bulb * Math.sin(6.2832 * f)));
    this.lamp_.intensity = 3.9;
    this.lamp_.angle = 0.62;
    const lit = this.lamp_.shadow;
    lit.camera.near = s * 4;
    lit.camera.far = s * 26;
    lit.bias = -0.0004;
    lit.normalBias = 0.006 * s;

    // Even light from above: many far lamps, one a pass, so corners stay darker
    const z = Math.sqrt(1 - c * 0.94);
    const ring = Math.sqrt(1 - z * z);
    this.sky_.position.copy(this.focus_).add(v(ring * Math.cos(6.2832 * d), z, ring * Math.sin(6.2832 * d) + 0.25).multiplyScalar(s * 12));
    this.sky_.intensity = 1.15;
    const cover = this.sky_.shadow;
    cover.camera.left = cover.camera.bottom = -s * 6;
    cover.camera.right = cover.camera.top = s * 6;
    cover.camera.near = s;
    cover.camera.far = s * 30;
    cover.camera.updateProjectionMatrix();
    cover.bias = -0.0006;
    cover.normalBias = 0.012 * s;
  }
}
