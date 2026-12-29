/**
 * @file last-press - What the player pressed last: the mouse or a key
 * @description A click tells that the hand is on the mouse. A button that was pressed with Enter sends a click too, so
 * the events before it decide.
 */

let isMouse = false;

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (ev) => (isMouse = ev.pointerType === 'mouse'), { capture: true, passive: true });
  window.addEventListener('keydown', () => (isMouse = false), { capture: true, passive: true });
}

export const wasMousePress = (): boolean => isMouse;
