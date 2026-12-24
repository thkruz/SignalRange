/**
 * @file focus-move - From one control to the next in a direction
 */

export type Direction = 'up' | 'down' | 'left' | 'right';
export type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

const FOCUSABLE = 'button, select, input, textarea, a[href], [tabindex]';

/** What the player can reach in there now, in reading order */
export function controlsIn(...scopes: readonly Element[]): HTMLElement[] {
  return scopes
    .flatMap((scope) => [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)])
    .filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden], [inert]') && (el.checkVisibility?.({ visibilityProperty: true }) ?? true));
}

/**
 * The nearest control in that direction, or -1. Sideways stays in the row; up and down take the control that is most
 * directly above or below.
 */
export function nextIndex(from: Box, boxes: readonly Box[], direction: Direction): number {
  const isSideways = direction === 'left' || direction === 'right';
  const isForward = direction === 'right' || direction === 'down';
  const [start, end, side, otherSide] = isSideways ? (['left', 'right', 'top', 'bottom'] as const) : (['top', 'bottom', 'left', 'right'] as const);
  let best = -1;
  let least = Number.POSITIVE_INFINITY;
  boxes.forEach((box, i) => {
    const middles = (box[start] + box[end] - from[start] - from[end]) / 2;
    const ahead = isForward ? middles : -middles;
    // Overlapping boxes of two rows are not ahead of each other
    const clear = isForward ? box[start] - from[end] : from[start] - box[end];
    if (ahead <= 1 || clear < -Math.min(from[end] - from[start], box[end] - box[start]) / 2) return;
    const aside = Math.max(0, box[side] - from[otherSide], from[side] - box[otherSide]);
    if (isSideways && aside > 0) return;
    const drift = Math.abs(box[side] + box[otherSide] - from[side] - from[otherSide]) / 2;
    const cost = Math.max(0, clear) + 3 * aside + drift * 0.3;
    if (cost < least) {
      least = cost;
      best = i;
    }
  });

  return best;
}
