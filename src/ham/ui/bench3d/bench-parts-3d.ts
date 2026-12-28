/**
 * @file bench-parts-3d - What stands on the 3D bench, as three.js objects
 * @description Loads the packed models, gives them materials by name, and draws a labeled box where there is no model yet.
 */

import { cableShapes } from '@app/site3d/cables/cable-shapes';
import type { RoutedRun } from '@app/site3d/cables/route-cables';
import { frame, Shape } from '@app/site3d/cables/shapes';
import type { Vec3 } from '@app/site3d/layout/site-layout';
import * as THREE from 'three';
import { MAST_PIGTAIL, OUTSIDE_PIGTAIL, type PlacedCable, type PlacedPlug } from './bench-layout-3d';
import { OUTSIDE_LEAD, type PartModel } from './bench-models';
import { join, KIT, mateOf } from './mates';
import { ANTENNA_LEAD, ANTENNA_PLUG, type DipolePose, dipoleAxis, dipoleHead, MAST_BRACKET, plugModel, UHF_BOOT_END } from './sdr-parts';

/** Surfaces of the cables and of the parts that are made here */
const LOOKS: Readonly<Record<string, readonly [string, number, number]>> = {
  PanelBlack: ['#131416', 0.46, 0],
  PanelCharcoal: ['#343941', 0.5, 0],
  PanelWhite: ['#dcdcd6', 0.5, 0],
  Nickel: ['#c9c4b9', 0.24, 1],
  Gold: ['#e8b85a', 0.24, 1],
  Steel: ['#aeb1b4', 0.3, 1],
  Aluminum: ['#c6c9cb', 0.4, 1],
  BlackOxide: ['#1b1c1e', 0.45, 0.7],
  Plastic: ['#17181a', 0.5, 0],
  PlasticGrey: ['#4a4e53', 0.48, 0],
  KeyDark: ['#2f343a', 0.52, 0],
  KeyRed: ['#a31410', 0.42, 0],
  Rubber: ['#101112', 0.7, 0],
  PTFE: ['#eceae2', 0.38, 0],
  Void: ['#050506', 0.95, 0],
  Blue: ['#1f4fa3', 0.45, 0],
  Mesh: ['#24272b', 0.7, 0],
  Glass: ['#0a0c0e', 0.1, 0],
  Box: ['#59656e', 0.55, 0],
};

/** From the antenna along the arm of the side bracket to the cable of the mast; from the screw of the bracket */
const MAST_LEAD: readonly Vec3[] = [
  [0.0095, 0.0137, 0],
  [0.014, 0.004, -0.012],
  [0.013, -0.012, -0.04],
  [0.012, -0.018, -0.16],
  [0.014, -0.02, -0.28],
  [0.043, -0.03, -0.315],
  [0.041, -0.1, -0.333],
];

/** From the pole to an upright dipole, clear of the foot, mm */
const DIPOLE_ARM = 82;
/** Radius of each section of an element, from the feed out, mm */
const ELEMENT_STEPS: readonly number[] = [4.5, 3.6, 2.8];

export class PartsLibrary {
  private readonly looks_ = new Map<string, THREE.Material>();
  private readonly models_ = new Map<string, THREE.Object3D>();
  private readonly made_: { dispose(): void }[] = [];

  /** Load every model that is asked for; one that fails is a plain box */
  /** `open` gives a model of the room's kit, already dressed */
  async load(models: Iterable<string>, open: (name: string) => Promise<THREE.Object3D | null>): Promise<void> {
    await Promise.all(
      [...new Set(models)].map(async (id) => {
        const made = await open(id);
        if (made) this.models_.set(id, made);
      })
    );
  }

  look(name: string): THREE.Material {
    let made = this.looks_.get(name);
    if (!made) {
      const [color, roughness, metalness] = LOOKS[name] ?? LOOKS.Box;
      made = new THREE.MeshStandardMaterial({ name, color, roughness, metalness });
      this.looks_.set(name, made);
    }

    return made;
  }

  private keep_<T extends { dispose(): void }>(thing: T): T {
    this.made_.push(thing);

    return thing;
  }

  private mesh_(geometry: THREE.BufferGeometry, look: string): THREE.Mesh {
    const mesh = new THREE.Mesh(this.keep_(geometry), this.look(look));
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    return mesh;
  }

  /** A block standing on the origin */
  block([w, h, d]: Vec3, look: string, at: Vec3 = [0, 0, 0]): THREE.Mesh {
    const mesh = this.mesh_(new THREE.BoxGeometry(w, h, d), look);
    mesh.position.set(at[0], at[1] + h / 2, at[2]);

    return mesh;
  }

  /** A copy of a model; null when there is none */
  model(id: string): THREE.Group | null {
    const found = this.models_.get(id)?.clone(true);

    return found ? new THREE.Group().add(found) : null;
  }

  part(id: string, label: string, model: PartModel): THREE.Group {
    if (model.model === OUTSIDE_LEAD) return this.outsideLead_();
    if (model.dipole) return this.dipole_(model.ports, model.dipole);
    const known = model.model === null ? null : this.model(model.model);
    if (known && model.lift) known.children[0].position.y += model.lift;
    const group = known ?? (model.round ? this.bar_(model) : this.box_(label, model));
    group.name = id;

    return group;
  }

  /**
   * The telescopic antenna. On the bench or the sill it stands on its tripod with its lead beside it; on the mast (`seat`:
   * the screw of the bracket, from the part's origin) the rods are on the side bracket, and the plug comes out of the wall plate.
   */
  antenna(seat?: Vec3): THREE.Group {
    const group = new THREE.Group();
    const stand = new THREE.Group();
    const add = (id: string, at: Vec3, roll = 0): void => {
      const made = this.model(id);
      if (!made) return;
      made.position.set(...at);
      made.rotation.z = roll;
      stand.add(made);
    };
    const [under, screw] = seat ? [MAST_BRACKET, mateOf(MAST_BRACKET, 'Mount')] : ['sdr-tripod', mateOf('sdr-tripod', 'Screw')];
    const mount = mateOf('sdr-dipole-base', 'Mount');
    const joined = screw && mount && join(screw, mount);
    if (seat) stand.position.set(...seat);
    add(under, [0, 0, 0]);
    if (joined?.ok) {
      // Both have their screw upright, so the base is not turned
      const [x, y, z] = joined.at;
      add('sdr-dipole-base', [x, y, z]);
      add('sdr-whip-long', [x - 0.0246, y + 0.0255, z], Math.PI / 2);
      add('sdr-whip-long', [x + 0.0246, y + 0.0255, z], -Math.PI / 2);
    }
    if (seat) stand.add(this.lead_(MAST_LEAD));
    group.add(stand);

    const [x, y, z] = seat ? [0, 0, 0] : ANTENNA_PLUG;
    const plug = this.model('sdr-sma-plug-end');
    if (plug) {
      plug.position.set(x, y, z);
      group.add(plug);
    }
    const back: Vec3 = [x, y, z - 0.02];
    const path: Vec3[] = seat ? [[0, 0, -MAST_PIGTAIL], back] : [ANTENNA_LEAD, [0.012, 0.09, 0.008], [0.022, 0.024, 0.012], [x, 0.004, z - 0.07], [x, y, z - 0.045], back];
    group.add(this.lead_(path));

    return group;
  }

  /** The lead of an antenna in the yard, on this side of the wall: from the plate to the jack at the origin */
  private outsideLead_(): THREE.Group {
    const group = new THREE.Group();
    const [plate, jack] = [this.model('ham-n-plug-end'), this.model('ham-uhf-jack-end')];
    plate?.position.set(0, 0, -OUTSIDE_PIGTAIL);
    plate?.rotation.set(0, Math.PI, 0);
    for (const end of [plate, jack]) if (end) group.add(end);
    const lead = new Shape();
    lead.tube(
      [-70, -56, -43].map((z): Vec3 => [0, 0, z]),
      5,
      14
    );
    group.add(this.mesh_(lead.geometry(), 'Rubber'));

    return group;
  }

  /** The thin lead of the antenna, along a smooth curve */
  private lead_(path: readonly Vec3[]): THREE.Mesh {
    const lead = new Shape();
    const curve = new THREE.CatmullRomCurve3(path.map((q) => new THREE.Vector3(...q)));
    lead.tube(
      curve.getPoints(48).map((q): Vec3 => [q.x * 1000, q.y * 1000, q.z * 1000]),
      1.4,
      10
    );

    return this.mesh_(lead.geometry(), 'Rubber');
  }

  /** The connector on the end of a lead, seated at its mating face; null when there is no model of it */
  plug({ at, out, family, gender, model }: PlacedPlug, cable: number): THREE.Group | null {
    const id = model ?? plugModel(family, gender);
    const made = id === null ? null : this.model(id);
    if (!made) return null;
    // The mating face of a power plug is not at its origin
    const into = KIT[id]?.mates[0]?.at[2] ?? 0;
    made.position.set(at[0] + out[0] * into, at[1] + out[1] * into, at[2] + out[2] * into);
    // The models face +Z, into the jack
    made.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...out).negate().normalize());
    // The lead runs on into the back of the connector
    const tail = new Shape();
    tail.tube(
      [0.012, 0.0195, 0.027].map((d): Vec3 => [(at[0] + out[0] * d) * 1000, (at[1] + out[1] * d) * 1000, (at[2] + out[2] * d) * 1000]),
      cable * 1000,
      10
    );

    return new THREE.Group().add(made, this.mesh_(tail.geometry(), 'Rubber'));
  }

  /** A lamp of a model, lit or as it was made */
  lamps(part: THREE.Object3D, model: string, lit: readonly string[]): void {
    for (const { node, color } of KIT[model]?.leds ?? []) {
      part.getObjectByName(node)?.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.userData.unlit ??= o.material;
        o.material = lit.includes(node) ? this.lamp_(color) : (o.userData.unlit as THREE.Material);
      });
    }
  }

  private lamp_(color: string): THREE.Material {
    const key = `lamp ${color}`;
    let made = this.looks_.get(key);
    if (!made) {
      made = new THREE.MeshStandardMaterial({ name: key, color, emissive: color, emissiveIntensity: 2.4, roughness: 0.4 });
      this.looks_.set(key, made);
    }

    return made;
  }

  /** A screw-on adapter: nut or thread at each end of a round body */
  /** A turned adapter: a hex to hold it by, a threaded barrel to each end */
  private bar_({ size, ports }: PartModel): THREE.Group {
    const shapes = new Map<string, Shape>();
    const of = (look: string): Shape => shapes.get(look) ?? shapes.set(look, new Shape()).get(look) ?? new Shape();
    const [middle, half] = [(size[1] / 2) * 1000, (size[2] / 2) * 1000];
    of('Nickel').round(frame([0, middle, 0], [0, 0, 1]), 7.4, 7.4, -4.5, 4.5, 6);
    for (const { at, out, family, radius } of ports.values()) {
      const r = radius * 1000;
      const metal = of(family === 'SMA' ? 'Gold' : 'Nickel');
      const f = frame([at[0] * 1000, at[1] * 1000, at[2] * 1000], out);
      const inner = 4.5 - half;
      metal.round(f, r * 0.82, r * 0.82, inner, 0, 32);
      for (let z = -7; z < -0.8; z += 1.4) metal.round(f, r * 0.96, r * 0.96, z, z + 0.7, 32);
      if (inner < -9) metal.round(f, r * 1.12, r * 1.12, inner, -8.5, 36);
      of('PTFE').round(f, r * 0.6, r * 0.6, 0, 0.3, 24);
      of('Gold').round(f, 0.9, 0.9, 0.2, 1, 12);
    }

    return this.group_(shapes);
  }

  /** A simple vertical: a weighted round foot with its socket, a loading coil and a telescopic whip */
  private vertical_(ports: PartModel['ports'], rod: number): THREE.Group {
    const shapes = new Map<string, Shape>();
    const of = (look: string): Shape => shapes.get(look) ?? shapes.set(look, new Shape()).get(look) ?? new Shape();
    const up = (y: number): ReturnType<typeof frame> => frame([0, y, 0], [0, 1, 0]);
    of('Rubber').round(up(0), 33, 33, 0, 4, 48);
    of('PanelBlack').round(up(4), 34, 30, 0, 17, 48);
    of('PanelBlack').round(up(21), 30, 14, 0, 9, 48);
    of('Nickel').round(up(30), 8, 8, 0, 8, 6);
    of('Plastic').round(up(38), 6.5, 6.5, 0, 34, 32);
    for (let y = 43; y < 68; y += 3.4) of('BlackOxide').round(up(y), 7.4, 7.4, 0, 1.7, 32);
    of('Nickel').round(up(72), 4.5, 3.5, 0, 6, 24);
    const top = 45 + rod * 1000;
    const section = (top - 78) / 4;
    for (let i = 0; i < 4; i++) {
      const r = 2.4 - i * 0.45;
      of('Steel').round(up(78 + i * section), r, r, 0, section, 16);
      of('Nickel').round(up(78 + (i + 1) * section - 3), r + 0.35, r + 0.35, 0, 3, 16);
    }
    of('Nickel').round(up(top), 2, 1.2, 0, 4, 16);
    for (const { at, out, radius } of ports.values()) {
      const r = radius * 1000;
      const f = frame([at[0] * 1000, at[1] * 1000, at[2] * 1000], out);
      of('Nickel').round(f, r, r, -12, 0, 32);
      of('Nickel').round(f, r * 1.15, r * 1.15, -12, -9, 6);
      of('PTFE').round(f, r * 0.62, r * 0.62, 0, 0.4, 20);
      of('Gold').round(f, 1.6, 1.6, 0.4, 1, 12);
    }

    return this.group_(shapes);
  }

  /**
   * The adjustable dipole: a weighted foot with the socket, a pole that slides, and two telescopic elements at their real
   * lengths, level on top of the pole or upright on an arm beside it.
   */
  private dipole_(ports: PartModel['ports'], pose: DipolePose): THREE.Group {
    const shapes = new Map<string, Shape>();
    const of = (look: string): Shape => shapes.get(look) ?? shapes.set(look, new Shape()).get(look) ?? new Shape();
    const upright = pose.orientation === 'vertical';
    const head = dipoleHead(pose) * 1000;
    const up = (y: number): ReturnType<typeof frame> => frame([0, y, 0], [0, 1, 0]);
    for (const x of [-52, 52]) for (const z of [-47, 47]) of('Rubber').round(frame([x, 0, z], [0, 1, 0]), 7, 7, 0, 3, 24);
    of('PanelBlack').block(up(0), 130, 120, 3, 33);
    of('PanelBlack').block(up(0), 130, 120, 33, 38, [122, 112]);
    of('Plastic').round(up(38), 25, 22, 0, 13, 48);
    of('Nickel').round(up(51), 11, 11, 0, 4, 6);
    // The pole is as long as the standard head is high; what is missing slides out of it
    const sleeve = Math.min(head - 30, 340);
    of('Aluminum').round(up(0), 9, 9, 40, sleeve, 28);
    of('KeyDark').round(up(sleeve), 12, 12, -14, 5, 28);
    of('Steel').round(up(0), 6, 6, sleeve, head, 24);
    const hub: Vec3 = [upright ? DIPOLE_ARM : 0, head, 0];
    if (upright) {
      of('Plastic').round(up(head), 13, 13, -15, 15, 28);
      of('Aluminum').round(frame([0, head, 0], [1, 0, 0]), 6, 6, 8, DIPOLE_ARM - 14, 24);
    }
    const axis: Vec3 = upright ? [0, 1, 0] : dipoleAxis(pose);
    const across: Vec3 = upright ? [0, 0, 1] : [0, 1, 0];
    of('Plastic').block(frame(hub, axis, across), 30, 34, -30, 30);
    of('KeyRed').block(frame(hub, axis, across), 30.6, 34.6, -2, 2);
    for (const [i, length] of pose.elementsM.entries()) {
      const tip = length * 1000;
      const f = frame(hub, i === 0 ? axis : [-axis[0], -axis[1], -axis[2]]);
      const from = 30;
      const step = (tip - 6 - from) / ELEMENT_STEPS.length;
      for (const [n, r] of ELEMENT_STEPS.entries()) {
        of(n === 0 ? 'Aluminum' : 'Steel').round(f, r, r, from + n * step, from + (n + 1) * step, 20);
        if (n < ELEMENT_STEPS.length - 1) of('KeyDark').round(f, r + 1.6, r + 1.6, from + (n + 1) * step - 9, from + (n + 1) * step, 20);
      }
      of('Rubber').round(f, 4.2, 4.2, tip - 8, tip, 20);
    }
    for (const { at, out, radius } of ports.values()) {
      const r = radius * 1000;
      const f = frame([at[0] * 1000, at[1] * 1000, at[2] * 1000], out);
      of('Nickel').round(f, r, r, -14, 0, 32);
      of('Nickel').round(f, r * 1.15, r * 1.15, -14, -10, 6);
      of('PTFE').round(f, r * 0.62, r * 0.62, 0, 0.4, 20);
      of('Gold').round(f, 1.6, 1.6, 0.4, 1, 12);
    }

    return this.group_(shapes);
  }

  private group_(shapes: ReadonlyMap<string, Shape>): THREE.Group {
    const group = new THREE.Group();
    for (const [look, shape] of shapes) group.add(this.mesh_(shape.geometry(), look));

    return group;
  }

  /** Stands for a part without a model: a box with its name, and a jack at each connector */
  private box_(label: string, { size, rod, ports }: PartModel): THREE.Group {
    if (rod) return this.vertical_(ports, rod);
    const shapes = new Map([
      ['Nickel', new Shape()],
      ['PTFE', new Shape()],
      ['Gold', new Shape()],
    ]);
    const [nickel, white, gold] = [...shapes.values()];
    for (const { at, out, radius } of ports.values()) {
      const f = frame([at[0] * 1000, at[1] * 1000, at[2] * 1000], out);
      nickel.round(f, radius * 1000, radius * 1000, -2, 0.4, 24);
      white.round(f, radius * 620, radius * 620, 0.4, 0.8, 20);
      gold.round(f, 1.6, 1.6, 0.8, 1.4, 12);
    }
    const group = this.group_(shapes);
    group.add(this.block(size, 'Box'));
    group.add(this.label_(label, size));

    return group;
  }

  /** The name on the top of a box, toward the front edge so nothing on top covers it */
  private label_(text: string, [w, h, d]: Vec3): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const g = canvas.getContext('2d');
    if (g) {
      g.fillStyle = '#f2efe4';
      g.fillRect(0, 0, 512, 160);
      g.fillStyle = '#15181a';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 58px sans-serif';
      const words = text.split(' ');
      const half = Math.ceil(words.length / 2);
      const lines = g.measureText(text).width < 480 ? [text] : [words.slice(0, half).join(' '), words.slice(half).join(' ')];
      for (const [i, line] of lines.entries()) g.fillText(line, 256, 80 + (i - (lines.length - 1) / 2) * 66, 490);
    }
    const map = this.keep_(new THREE.CanvasTexture(canvas));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const wide = Math.min(w * 0.92, 0.12);
    const label = new THREE.Mesh(this.keep_(new THREE.PlaneGeometry(wide, wide * 0.3125)), this.keep_(new THREE.MeshStandardMaterial({ map, roughness: 0.8 })));
    label.rotation.x = -Math.PI / 2;
    label.position.set(0, h + 0.0006, d / 2 - wide * 0.17);
    label.receiveShadow = true;

    return label;
  }

  dispose(): void {
    for (const m of this.looks_.values()) m.dispose();
    for (const thing of this.made_) thing.dispose();
    for (const model of this.models_.values()) {
      model.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
  }
}

/** The coupling nut, body and strain relief of a PL-259 plug, from the face of the jack outward, mm */
function uhfPlug({ at, out }: PlacedPlug, isLoose: boolean, cable: number, of: (look: string) => Shape): void {
  const f = frame([at[0] * 1000, at[1] * 1000, at[2] * 1000], out);
  of('Nickel').round(f, 9, 9, 0, 17, 24);
  for (const z of [2, 5, 8, 11, 14]) of('Steel').round(f, 9.3, 9.3, z, z + 1.4, 24);
  of('Nickel').round(f, 6.2, 5.4, 17, 32, 20);
  of('Rubber').round(f, 4.6, cable * 1.1, 32, UHF_BOOT_END, 14);
  if (isLoose) {
    of('PTFE').round(f, 6, 6, -0.4, 0, 20);
    of('Gold').round(f, 1.9, 1.3, -9, -0.4, 12);
  }
}

/** A cable without its plugs, and each plug by itself; by material */
export function drawCable(cable: PlacedCable): { cable: Map<string, Shape>; plugs: Map<string, Shape>[] } {
  const line = new Map<string, Shape>();
  const collect =
    (into: Map<string, Shape>) =>
    (look: string): Shape => {
      const shape = into.get(look) ?? new Shape();
      into.set(look, shape);

      return shape;
    };
  for (const { points } of cable.runs) {
    collect(line)('Rubber').tube(
      points.map((p): Vec3 => [p[0] * 1000, p[1] * 1000, p[2] * 1000]),
      cable.radius * 1000,
      10
    );
  }
  const plugs = cable.plugs.map((plug, i) => {
    const own = new Map<string, Shape>();
    const end = cable.runs[0]?.ends[i];
    if (plug.family === 'UHF' || !end) {
      uhfPlug(plug, plug.pick.startsWith('port:'), cable.radius * 1000, collect(own));

      return own;
    }

    // The shapes of a run are a line and its plugs; the line here is a stub inside the plug
    const stub = [0.014, 0.022].map((d): Vec3 => [end.at[0] + end.out[0] * d, end.at[1] + end.out[1] * d, end.at[2] + end.out[2] * d]);

    return cableShapes({ kind: 'rx', radiusM: cable.radius, runs: [{ points: stub, ends: [end] }] } as unknown as RoutedRun);
  });

  return { cable: line, plugs };
}
