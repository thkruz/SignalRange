/**
 * @file pad - What the player does with a gamepad, as actions
 * @description The one place that knows button numbers. Buttons that are down when the reading starts do nothing until
 * they are let go, so the press that opened something never works the thing it opened. Only directions repeat.
 */

import type { Direction } from './focus-move';

export type PadAction = Direction | 'choose' | 'back' | 'fold' | 'seat' | 'before' | 'next' | 'checklist' | 'menu';

/** The standard layout of the Gamepad API */
const BUTTONS: Readonly<Record<number, PadAction>> = {
  0: 'choose',
  1: 'back',
  2: 'fold',
  3: 'seat',
  4: 'before',
  5: 'next',
  8: 'checklist',
  9: 'menu',
  12: 'up',
  13: 'down',
  14: 'left',
  15: 'right',
};
const DIRECTIONS: readonly PadAction[] = ['up', 'down', 'left', 'right'];
const TILT = 0.55;
const REST = 0.18;
const FIRST_REPEAT_MS = 420;
const REPEAT_MS = 130;

export type PadState = Pick<Gamepad, 'axes'> & { readonly buttons: readonly Pick<GamepadButton, 'pressed'>[] };
export interface PadReading {
  actions: PadAction[];
  /** The right stick, from -1 to 1; 0 when it is let go */
  look: { x: number; y: number };
}

const tiltOf = (value = 0): number => (Math.abs(value) < REST ? 0 : (value - Math.sign(value) * REST) / (1 - REST));

function pressedOn({ buttons, axes: [x = 0, y = 0] }: PadState): Set<PadAction> {
  const down = new Set(buttons.flatMap(({ pressed }, i) => (pressed && BUTTONS[i] ? [BUTTONS[i]] : [])));
  if (Math.max(Math.abs(x), Math.abs(y)) > TILT) {
    if (Math.abs(x) > Math.abs(y)) down.add(x > 0 ? 'right' : 'left');
    else down.add(y > 0 ? 'down' : 'up');
  }

  return down;
}

export class PadReader {
  /** When each held action may come again; null before the first reading */
  private held_: Map<PadAction, number> | null = null;

  read(pad: PadState | null, nowMs: number): PadReading {
    if (!pad) {
      this.held_ = null;
      return { actions: [], look: { x: 0, y: 0 } };
    }
    const down = pressedOn(pad);
    const look = { x: tiltOf(pad.axes[2]), y: tiltOf(pad.axes[3]) };
    const before = this.held_;
    this.held_ = new Map([...down].map((action) => [action, before?.get(action) ?? (before ? nowMs + FIRST_REPEAT_MS : Number.POSITIVE_INFINITY)]));
    if (!before) return { actions: [], look };
    const actions = [...down].filter((action) => {
      if (!before.has(action)) return true;
      if (!DIRECTIONS.includes(action) || nowMs < (before.get(action) ?? 0)) return false;
      this.held_?.set(action, nowMs + REPEAT_MS);

      return true;
    });

    return { actions, look };
  }
}

/** The pad the player holds: the first with the standard layout, or else the first there is */
export function currentPad(): Gamepad | null {
  const pads = (navigator.getGamepads?.() ?? []).filter((pad): pad is Gamepad => !!pad?.connected);

  return pads.find(({ mapping }) => mapping === 'standard') ?? pads[0] ?? null;
}
