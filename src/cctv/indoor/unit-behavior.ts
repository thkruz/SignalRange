import type { Pen } from './draw';

/** Lamp name to color, 'color blink', or something falsy for off */
export type Lamps = Readonly<Record<string, string | false | undefined>>;

interface Behavior<S extends object> {
  defaults: S;
  /** Its screens move on their own */
  live?: boolean;
  running?(state: S): boolean;
  lamps?(state: S, names: readonly string[]): Lamps;
  /** Switches 0 or 1, knobs in degrees clockwise */
  pose?(state: S): Readonly<Record<string, boolean | number>>;
  draw?(pen: Pen, width: number, height: number, state: S, screen: string, time: number): void;
}

export type UnitState = Readonly<Record<string, unknown>>;
export type UnitBehavior = Behavior<UnitState>;

/** Checks a unit against its own state, then lets it stand in a list with the others */
export const unit = <S extends object>(behavior: Behavior<S>): UnitBehavior => behavior as unknown as UnitBehavior;
