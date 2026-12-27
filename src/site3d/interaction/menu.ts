/**
 * @file menu - The right-click menu on a part, plug or cable
 * @description Opens on right click, the Menu key, Shift+F10 or a long press. Every item is reachable with
 * four directions, choose and back, so a gamepad can drive it. The camera never moves.
 */

import './menu.css';

export interface MenuItem<Command = unknown> {
  id: string;
  label: string;
  /** Time, and the spares a swap uses, shown beside the name */
  detail?: string;
  disabled?: boolean;
  /** The mode the part is in now (mode items only) */
  checked?: boolean;
  command?: Command;
  /** A list of its own: the rest of the actions, the plugs and cables, or one of those */
  children?: Array<MenuItem<Command>>;
  /** Asked once before the command runs */
  confirm?: string;
}

export interface MenuModel<Command = unknown> {
  title: string;
  items: Array<MenuItem<Command>>;
}

export interface MenuRequest<Command = unknown> {
  /** The focusable shape the menu is about; focus goes back to it */
  anchor: Element;
  model: MenuModel<Command>;
  run: (command: Command, at: { x: number; y: number }) => void;
}

const LONG_PRESS_MS = 500;
const MOVE_LIMIT_PX = 6;
/** How long a pointer may cross other items on its way into an open submenu */
const SUB_GRACE_MS = 280;
const HINT_KEY = 'signalrange.partMenuHint';
const HINT_MS = 5000;
const EDGE = 8;

export class PartMenu {
  private static current_: PartMenu | null = null;

  private readonly root_: HTMLDivElement;
  private readonly panels_: HTMLDivElement[] = [];
  private readonly listeners_ = new AbortController();
  private graceTimer_: ReturnType<typeof setTimeout> | null = null;

  static open<Command>(request: MenuRequest<Command>, x: number, y: number): void {
    PartMenu.close(false);
    PartMenu.current_ = new PartMenu(request as MenuRequest, x, y);
  }

  static close(returnFocus = true): void {
    PartMenu.current_?.dispose_(returnFocus);
  }

  static isOpen(): boolean {
    return PartMenu.current_ !== null;
  }

  private constructor(
    private readonly request_: MenuRequest,
    private readonly x_: number,
    private readonly y_: number
  ) {
    hideHint();
    this.root_ = document.createElement('div');
    this.root_.className = 'pp-menu-layer';
    // A modal dialog is in the top layer: the menu has to live inside it to be seen and clicked
    (request_.anchor.closest('dialog') ?? document.body).appendChild(this.root_);
    const panel = this.panel_(request_.model.title, request_.model.items);
    this.place_(panel, x_, y_, x_);
    this.focusItem_(panel, 0);
    this.listen_();
  }

  private listen_(): void {
    const { signal } = this.listeners_;
    // Window capture runs before the close-up's own Escape handler and the game's shortcuts
    window.addEventListener('keydown', (ev) => this.onKey_(ev), { capture: true, signal });
    window.addEventListener(
      'pointerdown',
      (ev) => {
        if (this.root_.contains(ev.target as Node)) return;
        PartMenu.close(false);
        // Clicking away only dismisses: it must not also open what was under the pointer
        if (ev.button === 0) swallowNextClick();
      },
      { capture: true, signal }
    );
    window.addEventListener('resize', () => PartMenu.close(false), { signal });
    this.root_.addEventListener('contextmenu', (ev) => ev.preventDefault(), { signal });
    // The page under the menu must not see its clicks
    this.root_.addEventListener('click', (ev) => ev.stopPropagation(), { signal });
  }

  private panel_(title: string, items: MenuItem[], question?: string): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'pp-menu';
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', question ?? title);
    const head = document.createElement('div');
    head.className = 'pp-menu-title';
    head.textContent = question ?? title;
    panel.appendChild(head);
    for (const item of items) {
      panel.appendChild(this.itemButton_(panel, item));
    }
    this.root_.appendChild(panel);
    this.panels_.push(panel);

    return panel;
  }

  private itemButton_(panel: HTMLDivElement, item: MenuItem): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pp-menu-item';
    button.dataset.item = item.id;
    button.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemradio');
    button.tabIndex = -1;
    if (item.checked !== undefined) button.setAttribute('aria-checked', String(item.checked));
    if (item.disabled) button.setAttribute('aria-disabled', 'true');
    const label = document.createElement('span');
    label.className = 'pp-menu-label';
    label.textContent = item.label;
    button.appendChild(label);
    if (item.detail) {
      const detail = document.createElement('span');
      detail.className = 'pp-menu-detail';
      detail.textContent = item.detail;
      button.appendChild(detail);
    }
    if (item.children) {
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
    }
    button.addEventListener('click', () => this.choose_(panel, button, item));
    button.addEventListener('pointerenter', (ev) => {
      if (ev.pointerType !== 'mouse') return;
      this.clearGrace_();
      const hover = (): void => {
        if (item.children) this.openSub_(panel, button, item);
        else this.trim_(this.panels_.indexOf(panel) + 1);
        button.focus({ preventScroll: true });
      };
      if (this.panels_.indexOf(panel) < this.panels_.length - 1) this.graceTimer_ = setTimeout(hover, SUB_GRACE_MS);
      else hover();
    });
    // Reaching the submenu cancels the pending switch
    panel.addEventListener('pointerenter', () => this.clearGrace_());

    return button;
  }

  private choose_(panel: HTMLDivElement, button: HTMLButtonElement, item: MenuItem): void {
    this.clearGrace_();
    if (item.disabled) return;
    if (item.children) {
      this.openSub_(panel, button, item);
      this.focusItem_(this.panels_[this.panels_.length - 1], 0);
      return;
    }
    if (item.confirm) {
      this.ask_(panel, item);
      return;
    }
    if (!item.command) return;
    const run = this.request_.run;
    PartMenu.close();
    run(item.command, { x: this.x_, y: this.y_ });
  }

  /** The panel turns into the question; asked once */
  private ask_(panel: HTMLDivElement, item: MenuItem): void {
    const depth = this.panels_.indexOf(panel);
    const { left, top } = panel.getBoundingClientRect();
    this.trim_(depth);
    const sure: MenuItem = { ...item, confirm: undefined, label: item.label.replace(/\.\.\.$/u, '') };
    const ask = this.panel_('', [{ id: 'cancel', label: 'Cancel' }, sure], item.confirm);
    ask.querySelector('[data-item="cancel"]')!.addEventListener('click', () => PartMenu.close());
    this.place_(ask, left, top, left);
    this.focusItem_(ask, 0);
  }

  private openSub_(panel: HTMLDivElement, button: HTMLButtonElement, item: MenuItem): void {
    if (button.getAttribute('aria-expanded') === 'true') return;
    this.trim_(this.panels_.indexOf(panel) + 1);
    button.setAttribute('aria-expanded', 'true');
    const sub = this.panel_(item.label, item.children!);
    sub.dataset.opener = item.id;
    const from = button.getBoundingClientRect();
    const beside = panel.getBoundingClientRect();
    const depth = this.panels_.indexOf(panel);
    const before = depth > 0 ? this.panels_[depth - 1].getBoundingClientRect().left : beside.left;
    // Lists that already open to the left keep going left, so that none covers the one before it
    const left = beside.left < before && beside.left + 2 - sub.offsetWidth >= EDGE;
    this.place_(sub, left ? beside.left + 2 - sub.offsetWidth : beside.right - 2, from.top - 4, beside.left + 2);
  }

  /** Close every panel from `depth` on */
  private trim_(depth: number): void {
    for (const panel of this.panels_.splice(depth)) {
      panel.remove();
    }
    this.panels_.at(-1)?.querySelector('[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
  }

  /** At (x, y), flipped to end at `flipX` when it would leave the window on the right */
  private place_(panel: HTMLDivElement, x: number, y: number, flipX: number): void {
    const { offsetWidth: w, offsetHeight: h } = panel;
    const left = x + w <= window.innerWidth - EDGE ? x : flipX - w;
    panel.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - w - EDGE))}px`;
    panel.style.top = `${Math.max(EDGE, Math.min(y, window.innerHeight - h - EDGE))}px`;
  }

  private items_(panel: HTMLDivElement): HTMLButtonElement[] {
    return [...panel.querySelectorAll<HTMLButtonElement>('.pp-menu-item')];
  }

  private focusItem_(panel: HTMLDivElement, index: number): void {
    const items = this.items_(panel);
    items[(index + items.length) % items.length]?.focus({ preventScroll: false });
  }

  private onKey_(ev: KeyboardEvent): void {
    ev.stopPropagation();
    const panel = this.panels_[this.panels_.length - 1];
    const active = document.activeElement as HTMLButtonElement | null;
    const owner = this.panels_.find((p) => active && p.contains(active)) ?? panel;
    const items = this.items_(owner);
    const at = active ? items.indexOf(active) : -1;
    const back = (): void => {
      const depth = this.panels_.indexOf(owner);
      if (depth === 0) return;
      const opener = owner.dataset.opener;
      this.trim_(depth);
      this.panels_[depth - 1].querySelector<HTMLElement>(`[data-item="${CSS.escape(opener ?? '')}"]`)?.focus();
    };
    switch (ev.key) {
      case 'ArrowDown':
        this.focusItem_(owner, at + 1);
        break;
      case 'ArrowUp':
        this.focusItem_(owner, at < 0 ? -1 : at - 1);
        break;
      case 'Home':
        this.focusItem_(owner, 0);
        break;
      case 'End':
        this.focusItem_(owner, -1);
        break;
      case 'ArrowRight':
        if (active?.hasAttribute('aria-haspopup')) active.click();
        break;
      case 'ArrowLeft':
        back();
        break;
      case 'Escape':
        if (this.panels_.length > 1 && this.panels_.indexOf(owner) > 0) back();
        else PartMenu.close();
        break;
      case 'Tab':
        PartMenu.close();
        break;
      case 'Enter':
      case ' ':
        if (at >= 0) items[at].click();
        break;
      default:
        return;
    }
    ev.preventDefault();
  }

  private clearGrace_(): void {
    if (this.graceTimer_) clearTimeout(this.graceTimer_);
    this.graceTimer_ = null;
  }

  private dispose_(returnFocus: boolean): void {
    this.clearGrace_();
    this.listeners_.abort();
    this.root_.remove();
    PartMenu.current_ = null;
    const anchor = this.request_.anchor;
    if (returnFocus && anchor.isConnected) (anchor as HTMLElement).focus?.({ preventScroll: true });
  }
}

/** The click that follows a long press or a dismissing press does nothing */
function swallowNextClick(): void {
  const done = new AbortController();
  window.addEventListener(
    'click',
    (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      done.abort();
    },
    { capture: true, signal: done.signal }
  );
  // A press that ends in no click (a drag) must not eat the next one
  window.addEventListener('pointerdown', () => done.abort(), { capture: true, signal: done.signal });
}

let hint: HTMLDivElement | null = null;

/** Also for a view whose camera moves off from under it */
export function hideHint(): void {
  hint?.remove();
  hint = null;
}

/** "Right click for actions", on the first part the player points at, once */
function showHint(anchor: Element, x: number, y: number): void {
  try {
    if (localStorage.getItem(HINT_KEY)) return;
    localStorage.setItem(HINT_KEY, '1');
  } catch {
    return;
  }
  hint = document.createElement('div');
  hint.className = 'pp-menu-hint';
  hint.setAttribute('role', 'status');
  hint.textContent = 'Right click for actions';
  (anchor.closest('dialog') ?? document.body).appendChild(hint);
  hint.style.left = `${Math.max(EDGE, Math.min(x + 16, window.innerWidth - hint.offsetWidth - EDGE))}px`;
  hint.style.top = `${Math.max(EDGE, Math.min(y + 20, window.innerHeight - hint.offsetHeight - EDGE))}px`;
  const shown = hint;
  setTimeout(() => shown === hint && hideHint(), HINT_MS);
}

/** Where a menu opened from the keyboard goes: the part's pip or marker, else the middle of its shape */
export function anchorPoint(anchor: Element): { x: number; y: number } {
  const box = (anchor.querySelector('.pp-pip-svg, .pp-marker') ?? anchor).getBoundingClientRect();

  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/**
 * Give the targets under `root` their menu. `resolve` answers for a target element, or null for anything else.
 */
export function bindPartMenu<Command>(root: HTMLElement, selector: string, resolve: (target: Element) => MenuRequest<Command> | null): void {
  const targetOf = (ev: Event): Element | null => (ev.target as Element).closest?.(selector) ?? null;
  const openFor = (target: Element, x: number, y: number): boolean => {
    const request = resolve(target);
    if (!request || request.model.items.length === 0) return false;
    PartMenu.open(request, x, y);

    return true;
  };
  let press: ReturnType<typeof setTimeout> | null = null;
  let from: [number, number] = [0, 0];
  // While a press is pending the window is watched: a drag may stop the events or hold the pointer above `root`
  let watched: AbortController | null = null;
  const cancel = (): void => {
    if (press) clearTimeout(press);
    press = null;
    watched?.abort();
    watched = null;
  };

  root.addEventListener('contextmenu', (ev) => {
    const target = targetOf(ev);
    if (!target) return;
    ev.preventDefault();
    cancel();
    // A keyboard-made event has no useful position
    const at = ev.button === 2 || ev.clientX || ev.clientY ? { x: ev.clientX, y: ev.clientY } : anchorPoint(target);
    openFor(target, at.x, at.y);
  });
  root.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ContextMenu' && !(ev.key === 'F10' && ev.shiftKey)) return;
    const target = targetOf(ev);
    if (!target) return;
    ev.preventDefault();
    const at = anchorPoint(target);
    openFor(target, at.x, at.y);
  });
  root.addEventListener('pointerdown', (ev) => {
    cancel();
    const target = targetOf(ev);
    if (!target || ev.pointerType === 'mouse') return;
    from = [ev.clientX, ev.clientY];
    const pointer = ev.pointerId;
    watched = new AbortController();
    const opts = { capture: true, signal: watched.signal };
    const end = (e: PointerEvent): void => {
      if (e.pointerId === pointer) cancel();
    };
    window.addEventListener('pointerup', end, opts);
    window.addEventListener('pointercancel', end, opts);
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId === pointer && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > MOVE_LIMIT_PX) cancel();
      },
      opts
    );
    press = setTimeout(() => {
      cancel();
      // The view may be gone by now
      if (root.isConnected && openFor(target, from[0], from[1])) swallowNextClick();
    }, LONG_PRESS_MS);
  });
  root.addEventListener('pointerover', (ev) => {
    const target = targetOf(ev);
    if (target && ev.pointerType === 'mouse' && !PartMenu.isOpen()) showHint(target, ev.clientX, ev.clientY);
  });
}
