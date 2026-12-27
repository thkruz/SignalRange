/**
 * @file dressing - What lies around on a used site: stones, branches, leaves, weeds, offcuts and litter
 * @description Nothing is spread evenly. Loose things gather in drifts, along walls and canvas, and away from trodden paths.
 */

import * as THREE from 'three';
import { type GroundPlan, random, wander } from './terrain';
import type { SceneLayout } from './world';

type Options = { shadow?: boolean; plant?: boolean; within?: boolean; tint?: () => THREE.Color };

interface Site {
  post: boolean;
  layout: SceneLayout;
  plan: GroundPlan;
  parts: Map<string, THREE.Object3D>;
  /** Spots under the kit, kept clear: x, z, radius */
  keep: number[][];
  height: (x: number, z: number) => number;
  /** Meters to the canvas of the tent, and to the nearest wall */
  canvas: (x: number, z: number) => number;
  wall: (x: number, z: number) => number;
  place: (name: string, spots: THREE.Matrix4[], options?: Options) => void;
}

const near = (d: number, reach: number): number => Math.exp(-((d / reach) ** 2));

export function dress({ post, layout, plan, parts, keep, height, canvas, wall, place }: Site): void {
  const rnd = random(4177);
  const color = new THREE.Color();
  const names = (kind: string): string[] => [...parts.keys()].filter((n) => new RegExp(`^${kind}\\d$`, 'u').test(n));
  const blocked = (x: number, z: number, pad = 0): boolean => (!post && canvas(x, z) < 0.03 + pad) || keep.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r + pad);
  const path = (x: number, z: number): number =>
    Math.min(
      ...plan.paths.map(([ax, az, bx, bz]) => {
        const [dx, dz] = [bx - ax, bz - az];
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));

        return Math.hypot(x - ax - dx * t, z - az - dz * t);
      })
    );
  const lay = (x: number, z: number, size: number, sink = 0, tilt = 0.5): THREE.Matrix4 =>
    new THREE.Matrix4().compose(
      new THREE.Vector3(x, height(x, z) - size * sink, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * tilt, rnd() * 6.283, (rnd() - 0.5) * tilt, 'YXZ')),
      new THREE.Vector3(size, size * (0.8 + rnd() * 0.4), size)
    );

  // Never over a cable or a part the player has to see
  const shown = [
    ...Object.values(layout.marks.points).map(([x, y]) => [x, -y, 0.45]),
    ...Object.values(layout.marks.cables).flatMap((path) => path.map(([x, y]) => [x, -y, 0.22])),
  ];
  const covers = (x: number, z: number): boolean => shown.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r);

  interface Kind {
    count: number;
    area: number[];
    /** How likely something lies here, 0..1 */
    odds: (x: number, z: number) => number;
    size: () => number;
    sink?: number;
    tilt?: number;
    pad?: number;
    tint?: () => THREE.Color;
    options?: Options;
  }
  const scatter = (kind: string, { count, area, odds, size, sink = 0, tilt = 0.5, pad = 0, tint, options }: Kind): void => {
    const sets = new Map(names(kind).map((n): [string, THREE.Matrix4[]] => [n, []]));
    const list = [...sets.values()];
    if (list.length === 0) {
      return;
    }
    const [x0, x1, z0, z1] = area;
    for (let made = 0, tries = 0; made < count && tries < count * 40; tries++) {
      const [x, z] = [x0 + rnd() * (x1 - x0), z0 + rnd() * (z1 - z0)];
      const size0 = size();
      if (rnd() > odds(x, z) || blocked(x, z, pad) || (size0 > 0.035 && covers(x, z))) continue;
      list[Math.floor(rnd() * list.length)].push(lay(x, z, size0, sink, tilt));
      made++;
    }
    for (const [name, spots] of sets) place(name, spots, { ...options, tint });
  };

  const { yard } = plan;
  const inner = [yard.x - yard.hx - 1.2, yard.x + yard.hx + 1.2, yard.z - yard.hz - 1.2, yard.z + yard.hz + 1.2];
  const { north, west, east, south } = layout.walls;
  const wide = post ? [-13, 13, -17, 8] : [west + 0.6, east - 0.6, -north + 0.6, -south + 4];
  const rim = (x: number, z: number): number => near(plan.edge(x, z) + 0.3, 0.7);
  const drift = (x: number, z: number, scale: number, from: number): number => Math.min(1, Math.max(0, (wander(x * scale + 17, z * scale + 3) - from) * 5));
  const shelter = (x: number, z: number): number => Math.max(post ? 0 : near(canvas(x, z), 0.35), near(wall(x, z), 0.7));
  const away = (x: number, z: number): number => 1 - 0.85 * near(path(x, z), 0.45);
  const gray = (low: number, high: number) => (): THREE.Color => color.setRGB(1, 0.965, 0.91).multiplyScalar(low + (high - low) * rnd() ** 1.3);

  // Stones: mostly grit, few large ones; pushed off the paths and gathered in drifts
  const loose = (x: number, z: number): number => (0.1 + 0.8 * drift(x, z, 0.8, 0.5) + 0.8 * rim(x, z) + 0.8 * shelter(x, z)) * away(x, z);
  scatter('stone', {
    count: post ? 7000 : 15000,
    area: inner,
    odds: loose,
    size: () => 0.012 + 0.06 * rnd() ** 2.8,
    sink: 0.12,
    tilt: 1.4,
    tint: post ? gray(0.22, 0.62) : gray(0.8, 1.7),
  });
  scatter('rock', {
    count: post ? 200 : 260,
    area: wide,
    odds: (x, z) => 0.03 + 0.25 * drift(x, z, 0.5, 0.56) + 0.5 * rim(x, z) + 0.8 * shelter(x, z) * away(x, z),
    size: () => 0.045 + 0.13 * rnd() ** 2.4,
    sink: 0.14,
    tilt: 1.1,
    pad: 0.06,
    tint: post ? gray(0.35, 0.75) : gray(0.95, 1.7),
  });
  scatter('boulder', {
    count: post ? 20 : 17,
    area: post ? [-14, 14, -18, 5] : wide,
    odds: (x, z) => (plan.edge(x, z) < (post ? 1.2 : 0.4) || Math.abs(plan.side(x, z)) < 2 ? 0 : 0.3 + 0.7 * near(wall(x, z), 0.8)),
    size: () => 0.2 + 0.5 * rnd() ** 2,
    sink: 0.1,
    tilt: 0.5,
    pad: 0.5,
    tint: gray(0.6, 0.95),
  });

  // From the forest: leaves, twigs, bark, branches
  const brown = (): THREE.Color =>
    color
      .setRGB(0.95, 0.72, 0.48)
      .lerp(new THREE.Color(0.55, 0.42, 0.3), rnd())
      .multiplyScalar(0.55 + 0.8 * rnd());
  scatter('leaf', {
    count: post ? 420 : 160,
    area: wide,
    odds: (x, z) => 0.05 + 0.5 * drift(x, z, 0.65, 0.57) + 0.9 * shelter(x, z) + 0.25 * rim(x, z),
    size: () => 0.028 + 0.045 * rnd(),
    tilt: 0.7,
    tint: brown,
  });
  scatter('branch', {
    count: post ? 480 : 300,
    area: wide,
    odds: (x, z) => 0.06 + 0.4 * drift(x, z, 0.6, 0.55) + 0.7 * shelter(x, z) + (plan.edge(x, z) > 0 ? 0.2 : 0),
    size: () => 0.05 + 0.2 * rnd() ** 2.2,
    tilt: 0.25,
    tint: gray(0.6, 1.1),
  });
  scatter('bark', {
    count: post ? 260 : 90,
    area: wide,
    odds: (x, z) => 0.05 + 0.4 * drift(x, z, 0.6, 0.58) + 0.4 * shelter(x, z) + (plan.edge(x, z) > 0 ? 0.25 : 0),
    size: () => 0.03 + 0.09 * rnd(),
    tilt: 0.5,
    tint: gray(0.6, 1.1),
  });
  if (post) {
    const spots: Array<[string, number, number, number]> = [
      ['log0', 11.4, -10.9, 2.6],
      ['log0', -9.5, -10.5, 3.2],
      ['branch0', 6.1, -3.4, 0.9],
      ['branch1', -5.6, -4.9, 1.1],
      ['branch2', 3.9, -4.6, 0.7],
      ['branch0', 5.7, 1.9, 0.6],
    ];
    for (const name of new Set(spots.map((s) => s[0])))
      place(
        name,
        spots.filter((s) => s[0] === name).map(([, x, z, size]) => lay(x, z, size, 0, 0.12))
      );
  }

  // Left behind by people: offcuts and ties where the cables were made up, wood by the pallets
  const worked = (post ? [layout.network?.at, layout.box?.at, layout.vsat.at] : [[-1.75, -0.35], layout.vsat.at, layout.skylink.at, layout.generator.at]).filter(
    (p) => p !== undefined
  );
  const litter = (kind: string, count: number, reach: number, tint?: () => THREE.Color): void => {
    const all = names(kind);
    const sets = new Map(all.map((n): [string, THREE.Matrix4[]] => [n, []]));
    for (let i = 0; i < count; i++) {
      const [cx, cy] = worked[i % worked.length];
      const a = rnd() * 6.283;
      const r = 0.35 + reach * rnd();
      const [x, z] = [cx + Math.cos(a) * r, -cy + Math.sin(a) * r];
      if (!post && canvas(x, z) < 0.08) continue;
      if (covers(x, z)) continue;
      sets.get(all[Math.floor(rnd() * all.length)])?.push(lay(x, z, 1, 0, 0.1));
    }
    for (const [name, spots] of sets) place(name, spots, { tint });
  };
  litter('offcut', 16, 0.9);
  litter('tie', 14, 0.8);
  litter('offwood', 6, 1.6, gray(0.6, 1));
  const upright = (x: number, z: number, y: number, tilt: number, turn: number): THREE.Matrix4 =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, height(x, z) + y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, turn, 0, 'YXZ')), new THREE.Vector3(1, 1, 1));
  place('shovel0', [post ? upright(-4.9, -1.2, -0.13, 0.16, 0.7) : upright(3.75, 0.5, -0.12, -0.13, 0.5)]);
  if (!post) {
    place('bottle0', [upright(-7.05, -1.35, 0, 0, 2.2)], { shadow: false });
    place('carton0', [upright(4.15, -0.75, -0.01, 0, 0.35)]);
    // Carried in on boots
    const deck = 0.112;
    for (const [kind, count, size] of [
      ['stone', 70, 0.011],
      ['leaf', 2, 0.04],
    ] as Array<[string, number, number]>) {
      const all = names(kind);
      const sets = new Map(all.map((n): [string, THREE.Matrix4[]] => [n, []]));
      for (let i = 0; i < count; i++) {
        const deep = rnd() ** 1.8 * 4;
        const m = lay(0, 0, size * (0.6 + rnd()), 0, 0.4);
        m.setPosition(-deep * 0.35 + (rnd() - 0.5) * 1.5, deck + (Math.abs(-deep * 0.35) < 9 ? 0.006 : 0), -0.25 - deep);
        sets.get(all[Math.floor(rnd() * all.length)])?.push(m);
      }
      for (const [name, spots] of sets) place(name, spots, { within: true, tint: kind === 'leaf' ? brown : gray(0.4, 0.9) });
    }
  }

  // Grass and weeds: thick at the edges, thin tufts where nobody walks
  const plants = new Map<string, THREE.Matrix4[]>();
  const green = [...parts.keys()].filter((n) => /^(?:grass|weed)/u.test(n));
  const span = post ? { x0: -15, x1: 15, z0: -19, z1: 7, tries: 17000 } : { x0: west - 1, x1: east + 1, z0: -north - 1, z1: -south + 5, tries: 11000 };
  for (let i = 0; i < span.tries; i++) {
    const [x, z] = [span.x0 + rnd() * (span.x1 - span.x0), span.z0 + rnd() * (span.z1 - span.z0)];
    const edge = Math.min(plan.edge(x, z), Math.abs(plan.side(x, z)) - (post ? 1.25 : 2.2));
    const tuft = edge < -0.25 ? 0.05 * drift(x, z, 1.1, 0.62) * away(x, z) + (post ? 0 : 0.3 * near(canvas(x, z), 0.22) * drift(x, z, 0.9, 0.5)) : 0;
    const field = edge < -0.25 ? tuft : (0.05 + 0.5 * near(edge - 0.3, 1) + 0.35 * Math.min(1, Math.max(0, edge) / 3)) * (0.35 + 1.3 * drift(x, z, 0.5, 0.42));
    if (rnd() > field || blocked(x, z, 0.02)) continue;
    const weed = rnd() < (edge < 0 ? 0.25 : 0.06);
    const pool = green.filter((n) => n.startsWith('weed') === weed);
    const name = pool[Math.floor(rnd() * pool.length)];
    const size = (weed ? 0.6 : 0.65) + rnd() * 0.9;
    plants.set(name, [...(plants.get(name) ?? []), lay(x, z, edge < -0.25 ? size * 0.45 : size, 0.012, 0.15)]);
  }
  const dry = new THREE.Color(2.1, 1.65, 1.0);
  for (const [name, spots] of plants) {
    place(name, spots, {
      plant: true,
      tint: () =>
        color
          .setRGB(1.05, 1.08, 0.82)
          .lerp(dry, rnd() ** 1.1)
          .multiplyScalar(0.65 + 0.5 * rnd()),
    });
  }
}
