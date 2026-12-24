/**
 * @file bench-parts-3d - What stands on the 3D bench, as three.js objects
 * @description Loads the packed models, gives them materials by name, and draws a labeled box where there is no model yet.
 */

import { loadModel } from '@app/cctv/scene/load-model';
import { cableShapes } from '@app/site3d/cables/cable-shapes';
import type { RoutedRun } from '@app/site3d/cables/route-cables';
import { frame, Shape } from '@app/site3d/cables/shapes';
import type { Vec3 } from '@app/site3d/layout/site-layout';
import { getAssetUrl } from '@app/utils/asset-url';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PlacedCable, PlacedPlug } from './bench-layout-3d';
import type { PartModel } from './bench-models';

const FOLDER = '/assets/campaigns/ham-sdr/bench3d';

/** Models that have a file, and the picture of what is printed on them */
const FILES: Readonly<Record<string, string | null>> = {
  laptop: 'laptop-print.webp',
  'office-chair': null,
  'sdr-attenuator': 'sdr-attenuator-print.png',
  'sdr-dipole-base': null,
  'sdr-dongle': 'sdr-dongle-print.png',
  'sdr-sma-bnc': null,
  'sdr-terminator': 'sdr-terminator-print.png',
  'sdr-transceiver': 'sdr-transceiver-print.png',
  'sdr-tripod': null,
  'sdr-usb-hub': 'sdr-usb-hub-print.png',
  'sdr-whip-long': null,
  'sdr-whip-short': null,
};

/** Files of the older packer, which keeps the scale of the positions beside them */
const OLD_PACKING: ReadonlySet<string> = new Set(['laptop', 'office-chair']);

/** Color, roughness and metalness */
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
  Wood: ['#a47b52', 0.62, 0],
  WoodDark: ['#5e4630', 0.6, 0],
  Wall: ['#cfd0c9', 0.9, 0],
  Floor: ['#7d8488', 0.75, 0],
  Box: ['#59656e', 0.55, 0],
};

export class PartsLibrary {
  private readonly looks_ = new Map<string, THREE.Material>();
  private readonly models_ = new Map<string, THREE.Group>();
  private readonly made_: { dispose(): void }[] = [];

  /** Load every model that is asked for; one that fails is a plain box */
  async load(models: Iterable<string>, anisotropy: number): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const pictures = new THREE.TextureLoader();
    await Promise.all(
      [...new Set(models)].map(async (id) => {
        const print = FILES[id];
        if (print === undefined) return;
        const file = getAssetUrl(`${FOLDER}/${id}.glb`);
        const [scene, map] = await Promise.all([
          OLD_PACKING.has(id) ? loadModel(file) : loader.loadAsync(file).then((made) => made.scene),
          print ? pictures.loadAsync(getAssetUrl(`${FOLDER}/${print}`)) : null,
        ]);
        if (map) Object.assign(map, { flipY: false, colorSpace: THREE.SRGBColorSpace, anisotropy });
        scene.traverse((o) => {
          if (o instanceof THREE.Mesh) this.dress_(o, map);
        });
        this.models_.set(id, scene);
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

  private dress_(mesh: THREE.Mesh, map: THREE.Texture | null): void {
    const { name } = mesh.material as THREE.Material;
    if (name === 'Print') {
      const print = new THREE.MeshStandardMaterial({
        name,
        map,
        roughness: 0.55,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: 0,
        polygonOffsetUnits: -4,
      });
      print.visible = map !== null;
      mesh.material = this.keep_(print);
    } else {
      mesh.material = this.look(name);
      mesh.castShadow = name !== 'Glass';
      mesh.receiveShadow = true;
    }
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
    return this.models_.get(id)?.clone(true) ?? null;
  }

  part(id: string, label: string, model: PartModel): THREE.Group {
    const known = model.model === null ? null : this.model(model.model);
    const group = known ?? (model.round ? this.bar_(model) : this.box_(label, model));
    group.name = id;

    return group;
  }

  /** A screw-on adapter: nut or thread at each end of a round body */
  private bar_({ size, ports }: PartModel): THREE.Group {
    const shapes = new Map<string, Shape>();
    const of = (look: string): Shape => shapes.get(look) ?? shapes.set(look, new Shape()).get(look) ?? new Shape();
    const half = (size[2] / 2) * 1000;
    of('Nickel').round(frame([0, (size[1] / 2) * 1000, 0], [0, 0, 1]), 7, 7, -half + 9, half - 11, 6);
    for (const { at, out, family, radius } of ports.values()) {
      const r = radius * 1000;
      const f = frame([at[0] * 1000, at[1] * 1000, at[2] * 1000], out);
      of(family === 'SMA' ? 'Gold' : 'Nickel').round(f, r * 0.97, r * 0.97, -12, 0, family === 'SMA' ? 6 : 24);
      of('PTFE').round(f, r * 0.62, r * 0.62, 0, 0.3, 20);
      of('Gold').round(f, 0.9, 0.9, 0.2, 1, 10);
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
    if (rod) {
      const mast = this.mesh_(new THREE.CylinderGeometry(0.0014, 0.0022, rod, 12), 'Steel');
      mast.position.y = size[1] + rod / 2;
      const foot = this.mesh_(new THREE.CylinderGeometry(0.007, 0.011, 0.03, 20), 'BlackOxide');
      foot.position.y = size[1] + 0.015;
      group.add(mast, foot);
    }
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
  of('Rubber').round(f, 4.6, cable * 1.1, 32, 52, 14);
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

    return cableShapes({ kind: 'rx', radiusM: cable.radius, runs: [{ points: [], ends: [end] }] } as unknown as RoutedRun);
  });

  return { cable: line, plugs };
}
