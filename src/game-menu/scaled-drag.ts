import type Draggabilly from 'draggabilly';
import { displayScale } from './display-viewport';

/** Draggabilly's pointer deltas are screen pixels; its positions/transforms are layout pixels. */
export function scaleDragging(draggie: Draggabilly, element: HTMLElement, container: HTMLElement): void {
  // Runtime animation state in Draggabilly 3, absent from its public type declarations.
  const drag = draggie as Draggabilly & { dragPoint: { x: number; y: number } };
  let start = { x: 0, y: 0 };
  let bounds = { left: 0, top: 0, right: 0, bottom: 0 };
  draggie.on('dragStart', () => {
    const scale = displayScale();
    start = { ...draggie.position };
    const rect = element.getBoundingClientRect();
    const parent = container.getBoundingClientRect();
    bounds = {
      left: (parent.left - rect.left) / scale + container.clientLeft,
      top: (parent.top - rect.top) / scale + container.clientTop,
      right: (parent.left - rect.right) / scale + container.clientLeft + container.clientWidth,
      bottom: (parent.top - rect.bottom) / scale + container.clientTop + container.clientHeight,
    };
  });
  draggie.on('dragMove', (_event, _pointer, movement) => {
    const scale = displayScale();
    if (scale === 1) return;
    const x = Math.max(bounds.left, Math.min(bounds.right, movement.x / scale));
    const y = Math.max(bounds.top, Math.min(bounds.bottom, movement.y / scale));
    draggie.position.x = start.x + x;
    draggie.position.y = start.y + y;
    drag.dragPoint.x = x;
    drag.dragPoint.y = y;
  });
}

/**
 * Leave what a finger does inside a window to the page. Draggabilly takes every touch on its box and cancels it, so a
 * tap on a button or an answer never becomes a click. Call this before Draggabilly is made: only the bar drags then.
 */
export function letFingersUse(box: HTMLElement, onTouch: () => void): void {
  box.addEventListener(
    'touchstart',
    (event) => {
      const target = event.target as Element;
      if (target.closest('.draggable-box__title-bar') && !target.closest('button')) return;
      event.stopImmediatePropagation();
      onTouch();
    },
    { passive: true }
  );
}
