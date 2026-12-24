/**
 * @file moved-windows - The player moves a question or a paper by its title bar
 * @description The windows have fixed places in the rooms (room-windows.css). This adds a distance to that place, and takes
 * it away when the player goes to another unit, so that a window never waits on top of the next one.
 */

import { displayScale } from '@app/game-menu/display-viewport';

const TITLE = '.draggable-box__title-bar';
const X = '--moved-x';
const Y = '--moved-y';

interface Move {
  box: HTMLElement;
  pointer: number;
  /** The pointer and the distance at the start, in screen and layout pixels */
  from: { x: number; y: number };
  at: { x: number; y: number };
  /** How far the box may still go, in screen pixels */
  room: { left: number; right: number; up: number; down: number };
}

const between = (v: number, a: number, b: number): number => Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));
const distance = (box: HTMLElement, name: string): number => Number.parseFloat(box.style.getPropertyValue(name)) || 0;

export class MovedWindows {
  private move_: Move | null = null;
  private place_ = '';

  /** `windows` is the selector of what can be moved, `isActive` is false while the room does not place the windows, `onDrop` is told of every move */
  constructor(
    private readonly room_: HTMLElement,
    private readonly windows_: string,
    private readonly isActive_: () => boolean,
    private readonly onDrop_: () => void
  ) {
    document.addEventListener('pointerdown', this.onDown_, true);
    document.addEventListener('pointermove', this.onMove_, true);
    document.addEventListener('pointerup', this.onUp_, true);
    document.addEventListener('pointercancel', this.onUp_, true);
  }

  dispose(): void {
    document.removeEventListener('pointerdown', this.onDown_, true);
    document.removeEventListener('pointermove', this.onMove_, true);
    document.removeEventListener('pointerup', this.onUp_, true);
    document.removeEventListener('pointercancel', this.onUp_, true);
    this.putBackAll_();
  }

  /** Tell where the player is. Another place puts every window back. */
  at(place: string): void {
    if (place === this.place_) return;
    this.place_ = place;
    this.putBackAll_();
  }

  isMoved(box: HTMLElement | null): boolean {
    return !!box?.style.getPropertyValue(Y);
  }

  putBack(box: HTMLElement | null): void {
    if (this.move_?.box === box) this.move_ = null;
    box?.style.removeProperty(X);
    box?.style.removeProperty(Y);
  }

  private putBackAll_(): void {
    for (const box of document.querySelectorAll<HTMLElement>(this.windows_)) this.putBack(box);
  }

  private readonly onDown_ = (e: PointerEvent): void => {
    if (e.button !== 0 || !(e.target instanceof Element) || !this.isActive_()) return;
    const box = e.target.closest(TITLE)?.closest<HTMLElement>(this.windows_);
    if (!box || e.target.closest('button') || box.classList.contains('is-folded')) return;
    // The box has its own way of moving, which writes the places that the room overrules
    e.stopPropagation();
    e.preventDefault();
    // The page of the brief is a frame of its own, which would swallow the pointer
    box.setPointerCapture?.(e.pointerId);
    const a = box.getBoundingClientRect();
    const b = this.room_.getBoundingClientRect();
    this.move_ = {
      box,
      pointer: e.pointerId,
      from: { x: e.clientX, y: e.clientY },
      at: { x: distance(box, X), y: distance(box, Y) },
      room: { left: b.left - a.left, right: b.right - a.right, up: b.top - a.top, down: b.bottom - a.bottom },
    };
  };

  private readonly onMove_ = (e: PointerEvent): void => {
    const move = this.move_;
    if (move?.pointer !== e.pointerId) return;
    e.stopPropagation();
    const { box, from, at, room } = move;
    const scale = displayScale();
    box.style.setProperty(X, `${Math.round(at.x + between(e.clientX - from.x, room.left, room.right) / scale)}px`);
    box.style.setProperty(Y, `${Math.round(at.y + between(e.clientY - from.y, room.up, room.down) / scale)}px`);
  };

  private readonly onUp_ = (e: PointerEvent): void => {
    if (this.move_?.pointer !== e.pointerId) return;
    this.move_ = null;
    this.onDrop_();
  };
}
