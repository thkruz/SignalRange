/**
 * @file drag - Drag the picture to look around
 */

/** Let the player drag to look around. A drag never counts as a click on what is under it. */
export function dragToLook(el: HTMLElement, stage: { drag(dx: number, dy: number): void; settle(): void }, active: () => boolean): void {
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
    moved += Math.hypot(dx, dy);
    if (moved < 6) {
      return;
    }
    if (before < 6) {
      el.setPointerCapture(ev.pointerId);
      el.classList.add('is-dragging');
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
      if (moved >= 6) {
        moved = 0;
        ev.stopPropagation();
        ev.preventDefault();
      }
    },
    true
  );
}
