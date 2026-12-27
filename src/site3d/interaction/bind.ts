/**
 * @file bind - Pointer and keyboard on the parts of an overlay
 * @description Hover, keyboard focus, click, Enter and the right-click menu, the same everywhere.
 */

import { bindPartMenu, type MenuRequest } from './menu';

export interface PartBinding<Command = unknown> {
  /** The overlay elements that are parts */
  selector: string;
  /**
   * What the player points at now, or null. The pointer goes first; without it, what has keyboard focus. `by` says which.
   */
  point: (part: Element | null, by: 'pointer' | 'focus' | null) => void;
  /** Click, Enter or space */
  choose?: (part: Element) => void;
  /** The keyboard reached a part, which may be out of the picture */
  reached?: (part: Element) => void;
  menu?: (part: Element) => MenuRequest<Command> | null;
  /** Elements with a menu, when there are more than the parts */
  menuSelector?: string;
}

/** Returns a function that says again what is pointed at, for a picture that lost its highlight */
export function bindParts<Command>(root: HTMLElement, binding: PartBinding<Command>): () => void {
  let [hovered, focused]: Array<Element | null> = [null, null];
  const partOf = (ev: Event): Element | null => (ev.target as Element).closest?.(binding.selector) ?? null;
  const tell = (): void => {
    const [over, on] = [hovered?.isConnected ? hovered : null, focused?.isConnected ? focused : null];
    binding.point(over ?? on, over ? 'pointer' : on ? 'focus' : null);
  };
  root.addEventListener('pointerover', (ev) => {
    hovered = partOf(ev);
    tell();
  });
  root.addEventListener('pointerout', (ev) => {
    if (partOf(ev)) {
      hovered = null;
      tell();
    }
  });
  root.addEventListener('focusin', (ev) => {
    focused = partOf(ev);
    if (focused?.matches(':focus-visible')) binding.reached?.(focused);
    tell();
  });
  root.addEventListener('focusout', () => {
    focused = null;
    tell();
  });
  if (binding.choose) {
    const { choose } = binding;
    root.addEventListener('click', (ev) => {
      const part = partOf(ev);
      if (part) choose(part);
    });
    root.addEventListener('keydown', (ev) => {
      const part = ev.key === 'Enter' || ev.key === ' ' ? partOf(ev) : null;
      if (part) {
        ev.preventDefault();
        choose(part);
      }
    });
  }
  if (binding.menu) bindPartMenu(root, binding.menuSelector ?? binding.selector, binding.menu);

  return tell;
}
