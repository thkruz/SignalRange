/**
 * @file drag - Drag the picture to look around
 */

/** A press that moves less than this many pixels is a click */
export const CLICK_PX = 6;

export interface DragStage {
  drag(dx: number, dy: number): void;
  settle(): void;
  /** True where the first pixels must not make the picture jump */
  readonly isSmooth?: boolean;
}

/** Let the player drag to look around. A drag never counts as a click on what is under it. */
export function dragToLook(el: HTMLElement, stage: DragStage, active: () => boolean): void {
  let last: [number, number] | null = null;
  let moved = 0;
  el.addEventListener('pointerdown', (ev) => {
    last = active() && ev.button === 0 ? [ev.clientX, ev.clientY] : null;
    moved = 0;
  });
  el.addEventListener('pointermove', (ev) => {
    if (!last || ev.buttons === 0) {
      last = null;

      return;
    }
    const [dx, dy] = [ev.clientX - last[0], ev.clientY - last[1]];
    const before = moved;
    // Measured from the press, so that a slow start counts too; `last` stays there until then
    moved = stage.isSmooth && before < CLICK_PX ? Math.max(before, Math.hypot(dx, dy)) : before + Math.hypot(dx, dy);
    if (moved < CLICK_PX) {
      return;
    }
    if (before < CLICK_PX) {
      el.setPointerCapture(ev.pointerId);
      el.classList.add('is-dragging');
      if (stage.isSmooth) {
        // From here on: the pixels that told a drag from a click are not part of the turn
        last = [ev.clientX, ev.clientY];

        return;
      }
    }
    last = [ev.clientX, ev.clientY];
    stage.drag(dx / el.clientWidth, dy / el.clientHeight);
  });
  const end = (): void => {
    last = null;
    stage.settle();
    el.classList.remove('is-dragging');
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener(
    'click',
    (ev) => {
      if (moved >= CLICK_PX) {
        moved = 0;
        ev.stopPropagation();
        ev.preventDefault();
      }
    },
    true
  );
}
