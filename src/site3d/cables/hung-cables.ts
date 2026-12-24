import { type BufferGeometry } from 'three';
import { cableShapes, strapGeometry, tieGeometry } from './cable-shapes';
import { type Around, type DrawnPlan, hanging } from './natural';
import type { CablePlan, RoutedRun } from './route-cables';
import { type Buffers, buffersOf } from './shapes';
import type { Steps } from './steps';

/** The shapes of one cable by material */
export type Built = ReadonlyMap<string, Buffers>;

/** What changes in the picture of the cables */
export interface Drawing {
  /** Every cable as it is drawn now */
  readonly cables: readonly RoutedRun[];
  /** Those that are drawn anew */
  readonly built: ReadonlyMap<string, Built>;
  /** The straps, null for none. Undefined when they stay as they are. */
  readonly straps: Buffers | null | undefined;
}

/** The shapes of the cables of a station, made anew only for the cables that changed */
export class HungCables {
  private readonly drawn_ = new Map<string, RoutedRun>();
  /** How each cable of the router hangs, for as long as the router keeps it as it is */
  private readonly hung_ = new WeakMap<RoutedRun, RoutedRun>();
  private hasStraps_ = false;

  /** `smooth` is work on the shape of a cable after it is built, such as more pieces in its bends */
  constructor(private readonly smooth_: (g: BufferGeometry) => BufferGeometry = (g) => g) {}

  /** For a part under the pointer: the cables that moved as the router laid them, and the others as they hang */
  asLaid(routed: CablePlan): Drawing {
    const cables = routed.cables.map((c) => this.hung_.get(c) ?? c);

    return this.draw_({ ...routed, cables }, new Map(cables.filter((c) => this.drawn_.get(c.id) !== c).map((c) => [c.id, this.build_(c)])));
  }

  /** Lets the cables hang as real ones do, in small steps. Nothing changes here before the last one. */
  *settling(routed: CablePlan, around: Around): Steps<Drawing> {
    const plan = yield* hanging(routed, around);
    const built = new Map<string, Built>();
    const cables: RoutedRun[] = [];
    for (const c of plan.cables) {
      const old = this.drawn_.get(c.id);
      const isSame = old && JSON.stringify(old) === JSON.stringify(c);
      cables.push(isSame ? old : c);
      if (!isSame) {
        yield;
        built.set(c.id, this.build_(c));
      }
    }
    for (const [i, c] of cables.entries()) {
      this.hung_.set(routed.cables[i], c);
    }

    return this.draw_({ ...plan, cables }, built);
  }

  private build_(cable: RoutedRun): Built {
    return new Map([...cableShapes(cable)].map(([name, s]) => [name, buffersOf(this.smooth_(s.geometry()))]));
  }

  private draw_(plan: CablePlan & Partial<DrawnPlan>, built: ReadonlyMap<string, Built>): Drawing {
    const wanted = new Set(plan.cables.map((c) => c.id));
    const gone = [...this.drawn_.keys()].filter((id) => !wanted.has(id));
    for (const id of gone) {
      this.drawn_.delete(id);
    }
    for (const c of plan.cables) {
      this.drawn_.set(c.id, c);
    }
    const { straps, cables } = plan;
    // The bundles stay strapped while a part is dragged
    if (gone.length + built.size === 0 || (!straps && this.hasStraps_)) {
      return { cables, built, straps: undefined };
    }
    this.hasStraps_ = straps !== undefined;
    const shape = straps ? strapGeometry(straps) : tieGeometry(plan.ties);

    return { cables, built, straps: shape && buffersOf(shape) };
  }
}
