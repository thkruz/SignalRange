import type { BufferGeometry } from 'three';
import { CABLE_SPECS, materialOf, WAVEGUIDE } from './cable-kinds';
import { guideSides } from './guide';
import { bandAround, type Strap } from './held';
import { along, cross, dist, type P, sub, unit } from './path';
import { drawPlug } from './plug-shapes';
import type { RoutedRun, Tie } from './route-cables';
import { frame, Shape, sideways } from './shapes';

export type Shapes = Map<string, Shape>;

const mm = (v: readonly [number, number, number]): P => [v[0] * 1000, v[1] * 1000, v[2] * 1000];
/** CPR-137 flange */
const FLANGE = { wide: 68.25, narrow: 49.2, thick: 6 };
/** Longest piece of waveguide without a joint, mm */
const SECTION = 850;

const collector =
  (shapes: Shapes): ((material: string) => Shape) =>
  (material) => {
    const shape = shapes.get(material) ?? new Shape();
    shapes.set(material, shape);

    return shape;
  };

function waveguide(run: RoutedRun, shape: (material: string) => Shape): void {
  for (const { points } of run.runs) {
    const path = points.map(mm);
    const sides = guideSides(path);
    shape(CABLE_SPECS.waveguide.material).duct(path, sides, WAVEGUIDE.wide, WAVEGUIDE.narrow);
    const flange = (at: P, way: P, side: P, from: number, isPair: boolean): void => {
      const f = frame(at, way, side);
      const to = from + FLANGE.thick * (isPair ? 2 : 1);
      shape('Aluminum').block(f, FLANGE.wide, FLANGE.narrow, from, to);
      for (const x of [-1, 0, 1]) {
        for (const y of [-1, 1]) {
          shape('Steel').round(f, 4.4, 4.4, from - 3, to + 3, 6, x * (FLANGE.wide / 2 - 7), y * (FLANGE.narrow / 2 - 7));
        }
      }
    };
    const last = path.length - 1;
    flange(path[0], unit(sub(path[1], path[0])), sides[0], 0, false);
    flange(path[last], unit(sub(path[last - 1], path[last])), sides[last], 0, false);
    for (let i = 1; i <= last; i++) {
      const long = dist(path[i], path[i - 1]);
      const joints = Math.floor(long / SECTION);
      const way = unit(sub(path[i], path[i - 1]));
      for (let k = 1; k <= joints; k++) {
        flange(along(path[i - 1], way, (long * k) / (joints + 1)), way, sides[i], -FLANGE.thick, true);
      }
    }
  }
}

/** Everything of one cable, in station coordinates, by material */
export function cableShapes(run: RoutedRun): Shapes {
  const shapes: Shapes = new Map();
  const shape = collector(shapes);
  if (run.kind === 'waveguide') {
    waveguide(run, shape);

    return shapes;
  }
  const material = materialOf(run);
  const radius = run.radiusM * 1000;
  for (const { points, ends } of run.runs) {
    shape(material).tube(points.map(mm), radius);
    for (const e of ends) {
      drawPlug({ shape, f: frame(mm(e.at), e.out), plug: e.plug, radius, material });
    }
  }

  return shapes;
}

/** Hook-and-loop straps around the bundles */
export function tieGeometry(ties: readonly Tie[]): BufferGeometry | null {
  const shape = new Shape();
  for (const t of ties) {
    const f = frame(mm(t.at), unit(crossOf(t)), t.across);
    const [w, h] = [t.wide * 2000 + 2, t.high * 2000 + 2];
    for (const s of [-1, 1]) {
      shape.block(f, w + 2.4, 1.2, -6.5, 6.5, undefined, 0, (s * (h + 1.2)) / 2);
      shape.block(f, 1.2, h, -6.5, 6.5, undefined, (s * (w + 1.2)) / 2, 0);
    }
  }

  return shape.isEmpty ? null : shape.geometry();
}

const crossOf = ({ across: a, up: u }: Tie): P => [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];

/** Half the width of a strap and how thick it is, mm */
const STRAP = { half: 6.5, thick: 1.1 };

/** Straps that lie tight around the cables of a bundle */
export function strapGeometry(straps: readonly Strap[]): BufferGeometry | null {
  const shape = new Shape();
  for (const s of straps) {
    const level = sideways(s.along);
    const up = cross(s.along, level);
    const rim = bandAround(s, level, up, STRAP.thick);
    const inner = bandAround(s, level, up, 0.05);
    for (const [i, a] of rim.entries()) {
      const b = rim[(i + 1) % rim.length];
      const edge = (p: P, k: number): P => along(p, s.along, STRAP.half * k);
      shape.face([edge(a, -1), edge(b, -1), edge(b, 1), edge(a, 1)]);
      const [c, d] = [inner[i], inner[(i + 1) % inner.length]];
      if (inner.length === rim.length) {
        shape.face([edge(a, 1), edge(b, 1), edge(d, 1), edge(c, 1)]);
        shape.face([edge(b, -1), edge(a, -1), edge(c, -1), edge(d, -1)]);
      }
    }
  }

  return shape.isEmpty ? null : shape.geometry();
}
