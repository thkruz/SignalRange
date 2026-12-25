import { Box3, CanvasTexture, Group, MathUtils, type Mesh, type MeshStandardMaterial, type Object3D, Quaternion, type Ray, SRGBColorSpace, Vector3 } from 'three';
import { isMesh } from '../scene/load-model';
import { BEHAVIORS } from './behaviors';
import type { Pen } from './draw';
import { lampWords } from './lamp-words';
import { ledMaterial, type Materials, screenMaterial } from './materials';
import type { UnitBehavior, UnitState } from './unit-behavior';

const PX_PER_MM = 6;
const MAX_SCREEN_PX = 1600;
/** Flat overlays and lights: keep them out of contact shading and shadows */
const OVERLAY = new Set(['Print', 'Glass', 'Screen', 'Led', 'Perforated', 'Lamp', 'Daylight', 'WarmLamp', 'SoftLamp', 'Window', 'Mesh']);
const LAMP: Readonly<Record<string, string>> = { green: '#1dff5a', amber: '#ff9a14', red: '#ff2416', blue: '#3a8bff', white: '#f4f7ff' };
/** With color-vision-safe colors on: green leans to blue, amber to yellow, red to vermilion */
const SAFE_LAMP: Readonly<Record<string, string>> = { ...LAMP, green: '#14e6d0', amber: '#ffe94a', red: '#ff5a00' };
const CONTROL = /^(Toggle|Rocker|Knob)_(.+)$/u;
const MOVING = /^(?:Btn|Toggle|Rocker|Knob|Fan|Louver)_/u;
/** The blades of the air intake are built open. This turn closes them, in four seconds from end to end. */
const SHUT = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), MathUtils.degToRad(-55));
const LOUVER_SECONDS = 4;
/** Only the wall between the rooms stops the light of the lamps; the rest would shade what the lamps in the walls light */
const OPEN_WALLS: Readonly<Record<string, RegExp>> = { room: /^Wall_(?!left)/u, 'ops-room': /^Wall_(?!right)/u };
/** The pictures are laid out for 10 px per mm. The canvas has fewer pixels, and the pen is scaled. */
const DRAWN_PX_PER_MM = 10;
const DRAWN_MAX_PX = 2620;

interface Control {
  kind: string;
  name: string;
  node: Object3D;
  rest: Quaternion;
  value: number;
  goal: number;
}

interface Screen {
  pen: Pen;
  texture: CanvasTexture;
  width: number;
  height: number;
  scale: number;
}

const AXIS = new Vector3();
const TURN = new Quaternion();

/** The game often sends new objects that say the same thing */
export function isSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const [x, y] = [Object.entries(a), b as Record<string, unknown>];

  return x.length === Object.keys(b).length && x.every(([k, v]) => isSame(v, y[k]));
}

/** One piece of equipment: its lamps, switches, fans and screens follow the state it is given */
export class RoomUnit extends Group {
  /** Parts that the room may join with others of the same material, because nothing about them changes */
  readonly fixed: Mesh[] = [];
  readonly moving: Mesh[] = [];
  /** Which one it is, such as hpa.A */
  key = '';
  private readonly behavior_: UnitBehavior;
  private state_: UnitState;
  /** In the unit's own axes, taken before the room joins its still parts with others */
  private readonly bounds_ = new Box3();
  private readonly leds_ = new Map<string, MeshStandardMaterial>();
  private readonly screens_ = new Map<string, Screen>();
  private readonly controls_: Control[] = [];
  private readonly fans_: Object3D[] = [];
  private readonly louvers_: { node: Object3D; open: Quaternion; shut: Quaternion }[] = [];
  /** 0 open to 1 closed */
  private shut_ = 0;
  private time_ = 0;
  private spin_ = 1;
  private redrawIn_ = 0;
  private isDirty_ = true;

  constructor(id: string, model: Object3D, materials: Materials) {
    super();
    this.name = id;
    this.behavior_ = BEHAVIORS[id] ?? { defaults: {} };
    this.state_ = { ...this.behavior_.defaults };
    this.add(model);
    this.bounds_.setFromObject(model);
    model.traverse((o) => {
      if (/^Louver_\d+$/u.test(o.name)) this.louvers_.push({ node: o, open: o.quaternion.clone(), shut: o.quaternion.clone().multiply(SHUT) });
      if (isMesh(o)) this.dress_(o, materials);
      // The loader splits a part with several materials into children x_1, x_2
      if (MOVING.test(o.parent?.name ?? '')) return;
      const [, kind, name] = CONTROL.exec(o.name) ?? [];
      if (kind) this.controls_.push({ kind, name, node: o, rest: o.quaternion.clone(), value: 0, goal: 0 });
      if (o.name.startsWith('Fan_')) this.fans_.push(o);
    });
    // The room is placed once and takes its state by this key; nothing else names it
    if (id === 'room') this.key = id;
    this.setState({});
    for (const c of this.controls_) c.value = c.goal;
  }

  /** Its status lamps in words; empty when it has none */
  get lampWords(): string {
    const names = [...this.leds_.keys()];

    return lampWords(names, this.behavior_.lamps?.(this.state_, names) ?? {});
  }

  /** The size of the space it fills around a point of the room, when it has lamps and the point is on it */
  lampSizeAt(point: Vector3): number | undefined {
    if (this.leds_.size === 0) return undefined;
    const box = this.space_();

    return box.containsPoint(point) ? box.getSize(new Vector3()).length() : undefined;
  }

  /** It has lamps and the ray goes through its space, whatever is in front */
  isLampsUnder(ray: Ray): boolean {
    return this.leds_.size > 0 && ray.intersectsBox(this.space_());
  }

  private space_(): Box3 {
    return this.bounds_.clone().applyMatrix4(this.matrixWorld).expandByScalar(0.01);
  }

  /** Something about it moves or lights up */
  get isLive(): boolean {
    return this.leds_.size + this.screens_.size + this.controls_.length + this.fans_.length + this.louvers_.length > 0;
  }

  private dress_(mesh: Mesh, materials: Materials): void {
    const kind = (mesh.material as MeshStandardMaterial).name;
    const owner = /^(?:LED|Screen)_/u.test(mesh.name) || !mesh.parent ? mesh : mesh.parent;
    let isLit = true;
    if (kind === 'Led') {
      const led = ledMaterial();
      mesh.material = led;
      this.leds_.set(owner.name.slice(4), led);
    } else if (kind === 'Screen') mesh.material = this.addScreen_(owner);
    else {
      if (!materials[kind]) throw new Error(`${this.name} needs a material named ${kind}`);
      mesh.material = materials[kind];
      isLit = false;
    }
    mesh.castShadow = !OVERLAY.has(kind) && !OPEN_WALLS[this.name]?.test(owner.name);
    mesh.receiveShadow = !['Glass', 'Window'].includes(kind);
    mesh.userData.isOverlay = OVERLAY.has(kind);
    if (kind === 'Print') mesh.renderOrder = 1;
    if (kind === 'Glass' || kind === 'Window') mesh.renderOrder = 2;
    let node: Object3D | null = mesh;
    while (node && !MOVING.test(node.name)) node = node.parent;
    (node || isLit ? this.moving : this.fixed).push(mesh);
  }

  private addScreen_(owner: Object3D): MeshStandardMaterial {
    const { w, h } = owner.userData as { w: number; h: number };
    const drawn = Math.min(DRAWN_PX_PER_MM, DRAWN_MAX_PX / w);
    const real = Math.min(PX_PER_MM, MAX_SCREEN_PX / w);
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(w * real), height: Math.round(h * real) });
    const texture = Object.assign(new CanvasTexture(canvas), { flipY: false, colorSpace: SRGBColorSpace, anisotropy: 8 });
    const pen = canvas.getContext('2d');
    if (pen) this.screens_.set(owner.name.slice(7), { pen, texture, width: Math.round(w * drawn), height: Math.round(h * drawn), scale: real / drawn });

    return screenMaterial(texture);
  }

  /** New state goes on top of the old. Fields with undefined are left as they are. */
  setState(patch: UnitState): void {
    const news = Object.entries(patch).filter(([k, v]) => v !== undefined && !isSame(this.state_[k], v));
    this.state_ = { ...this.state_, ...Object.fromEntries(news) };
    if (news.length > 0) this.isDirty_ = true;
    const pose = this.behavior_.pose?.(this.state_) ?? {};
    for (const c of this.controls_) if (c.name in pose) c.goal = Number(pose[c.name]);
  }

  /** The clock on a screen has moved on */
  redraw(): void {
    this.isDirty_ = true;
  }

  tick(dt: number): void {
    this.time_ += dt;
    const isRunning = this.behavior_.running?.(this.state_) ?? this.state_.isPowered !== false;
    this.light_();
    const ease = 1 - Math.exp(-dt * 22);
    for (const c of this.controls_) {
      c.value += (c.goal - c.value) * ease;
      if (c.kind === 'Knob') TURN.setFromAxisAngle(AXIS.set(0, 0, 1), MathUtils.degToRad(-c.value));
      else {
        const throwRad = c.kind === 'Toggle' ? 0.3 : 0.13; // value 1 = up
        TURN.setFromAxisAngle(AXIS.set(1, 0, 0), throwRad * (1 - 2 * c.value));
      }
      c.node.quaternion.copy(c.rest).multiply(TURN);
    }
    this.spin_ += (Number(isRunning) - this.spin_) * (1 - Math.exp(-dt * 1.5));
    for (const f of this.fans_) f.rotateZ(dt * 31 * this.spin_);
    this.moveLouvers_(dt);
    this.redrawIn_ -= dt;
    if (!this.isDirty_ && !(this.behavior_.live && this.redrawIn_ <= 0)) return;
    this.isDirty_ = false;
    this.redrawIn_ = 0.2;
    this.drawScreens_(isRunning);
  }

  private moveLouvers_(dt: number): void {
    const goal = Number(this.state_.isAirMoving === false);
    if (this.shut_ === goal) return;
    const step = dt / LOUVER_SECONDS;
    this.shut_ += Math.max(-step, Math.min(step, goal - this.shut_));
    for (const { node, open, shut } of this.louvers_) node.quaternion.copy(open).slerp(shut, this.shut_);
  }

  private light_(): void {
    const names = [...this.leds_.keys()];
    if (names.length === 0) return;
    const lamps = this.behavior_.lamps?.(this.state_, names) ?? {};
    for (const [name, m] of this.leds_) {
      const [color, blink] = String(lamps[name] || '').split(' ');
      const shades = document.documentElement.classList.contains('color-safe') ? SAFE_LAMP : LAMP;
      const isOn = color !== '' && (!blink || this.time_ % 1 < 0.5);
      if (m.userData.shown === (isOn ? color : '')) continue;
      m.userData.shown = isOn ? color : '';
      m.emissive.set(isOn ? shades[color] : '#000000');
      m.emissiveIntensity = 1.7;
      m.color.set(isOn ? shades[color] : '#565957').multiplyScalar(isOn ? 0.4 : 0.6);
    }
  }

  private drawScreens_(isRunning: boolean): void {
    for (const [name, { pen, texture, width, height, scale }] of this.screens_) {
      pen.resetTransform();
      pen.fillStyle = '#000';
      pen.fillRect(0, 0, pen.canvas.width, pen.canvas.height);
      pen.scale(scale, scale);
      if (isRunning) this.behavior_.draw?.(pen, width, height, this.state_, name, this.time_);
      texture.needsUpdate = true;
    }
  }
}
