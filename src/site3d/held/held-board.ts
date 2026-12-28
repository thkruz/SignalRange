/**
 * @file held-board - A clipboard the player holds up in the scene: sheets on a board, index tabs at the side
 * @description The board is a picture taken in the light of the place; the sheet on it is ordinary HTML laid over the
 * paper, so it stays sharp and can be scrolled, typed in and read aloud. It is no window: the scene, the notebook and
 * the radio stay in use beside it.
 */

import { prefersReducedMotion } from '@app/game-menu/display-preferences';
import type { BoardPicture, Studio } from './board-picture';
import { type Quad, quadMatrix, quadSize } from './quad';
import './held-board.css';

export interface HeldPage {
  id: string;
  label: string;
  /** Count or mark on the index tab */
  badge?(): string | undefined;
  /** Attribute that names the tab for the rest of the game */
  mark?: [name: string, value: string];
  /** The page as it is put on the board; null when it is not there (any more) */
  take(): HTMLElement | null;
  /** The page leaves the board */
  leave?(): void;
}

export interface HeldBoardOptions {
  item: string;
  label: string;
  pages: readonly HeldPage[];
  first: string;
  studio(): (Studio & { key: string }) | null;
  /** The player puts it down */
  onPutDown(): void;
}

type Photographer = typeof import('./board-picture').BoardPhotographer;
type LitStudio = Studio & { key: string };

// Only the blank board is reusable. Sheets and tabs still come from the live mission.
// Each scene owns at most one size per lighting setup (tent, outside or forward post).
const pictures = new WeakMap<Studio['scene'], Map<string, { height: number; density: number; picture: BoardPicture }>>();
function boardPhoto(studio: LitStudio, height: number, Camera: Photographer): BoardPicture {
  const density = Math.min(2, window.devicePixelRatio || 1);
  let byLight = pictures.get(studio.scene);
  if (!byLight) {
    byLight = new Map();
    pictures.set(studio.scene, byLight);
  }
  const saved = byLight.get(studio.key);
  if (saved && saved.height === height && saved.density === density) return saved.picture;
  const camera = new Camera();
  try {
    const picture = camera.take(studio, height, density);
    byLight.set(studio.key, { height, density, picture });
    return picture;
  } finally {
    camera.dispose();
  }
}

/** Prepare during scene loading, before the first press of C. Failure still leaves the flat board. */
export async function prepareBoards(studios: LitStudio[]): Promise<void> {
  try {
    const { BoardPhotographer } = await import('./board-picture');
    const { height } = boardPlace(window.innerWidth, window.innerHeight);
    for (const studio of studios) boardPhoto(studio, height, BoardPhotographer);
  } catch (error) {
    console.warn('Could not prepare the clipboard', error);
  }
}

/** Width of the index tabs beside the board, and the air at the edge of the screen */
const TABS = 116;
const EDGE = 28;
/** The board and its tabs never take more of the screen than this */
const MAX_SHARE = 0.45;
/** Board and air in the picture: what of the picture's width is empty at each side */
const AIR = 0.085;
const ASPECT = 0.8;
const MOVE_MS = 250;

/** Height of the board's picture, and its left edge, for a screen */
export function boardPlace(screenWidth: number, screenHeight: number): { height: number; left: number; top: number; tabs: number } {
  const tabs = Math.round(TABS * Math.min(1, Math.max(0.8, screenHeight / 1080)));
  const widest = (screenWidth * MAX_SHARE - tabs) / (1 - 2 * AIR);
  const height = Math.round(Math.min(screenHeight * 0.965, widest / ASPECT));
  const width = height * ASPECT;

  return { height, left: Math.round(screenWidth - EDGE - tabs - width * (1 - AIR)), top: Math.round((screenHeight - height) / 2), tabs };
}

/** Without a graphics picture the sheet lies on this board, drawn in CSS */
function flatQuads(width: number, height: number): { sheet: Quad; board: Quad } {
  const rect = (x: number, y: number, r: number, b: number): Quad => [
    [x * width, y * height],
    [r * width, y * height],
    [r * width, b * height],
    [x * width, b * height],
  ];

  return { sheet: rect(0.13, 0.13, 0.87, 0.94), board: rect(0.09, 0.05, 0.91, 0.96) };
}

export class HeldBoard {
  readonly element: HTMLElement;
  private readonly lift_: HTMLElement;
  private readonly sheet_: HTMLElement;
  private readonly tabs_: HTMLElement;
  private readonly slots_ = new Map<string, HTMLElement>();
  private readonly scroll_ = new Map<string, number>();
  private page_: HeldPage | null = null;
  private canvas_: HTMLCanvasElement | null = null;
  private photographer_: Photographer | null = null;
  private light_: string | null = null;
  private timer_: number | null = null;
  private isGone_ = false;
  private readonly onResize_ = (): void => this.fit_(true);

  constructor(private readonly options_: HeldBoardOptions) {
    const root = document.createElement('section');
    root.className = 'held-board';
    root.dataset.held = options_.item;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', options_.label);
    root.tabIndex = -1;
    root.innerHTML = `<div class="held-lift"><div class="held-flat" hidden></div><div class="held-sheet"><div class="held-tabs" role="group" aria-label="Sheets"></div><div class="held-paper"></div></div><button type="button" class="held-down"><kbd aria-hidden="true">C</kbd><span>Put down</span></button></div>`;
    this.element = root;
    this.lift_ = root.querySelector('.held-lift')!;
    this.sheet_ = root.querySelector('.held-sheet')!;
    this.tabs_ = root.querySelector('.held-tabs')!;
    root.querySelector('.held-down')!.addEventListener('click', () => options_.onPutDown());
    for (const page of options_.pages) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.dataset.cbkPage = page.id;
      if (page.mark) tab.setAttribute(...page.mark);
      tab.textContent = page.label;
      tab.addEventListener('click', (e) => {
        // The tab turns the sheet on the board; the same mark elsewhere in the game switches the whole view
        e.stopPropagation();
        this.show(page.id);
      });
      this.tabs_.append(tab);
      const slot = document.createElement('section');
      slot.className = 'held-page';
      slot.hidden = true;
      slot.tabIndex = -1;
      this.sheet_.querySelector('.held-paper')!.append(slot);
      this.slots_.set(page.id, slot);
    }
  }

  get activePage(): string | null {
    return this.page_?.id ?? null;
  }

  /** Bring it into view; `host` is where it goes in the document */
  async raise(host: HTMLElement): Promise<void> {
    host.append(this.element);
    this.show(this.options_.first);
    window.addEventListener('resize', this.onResize_);
    this.timer_ = window.setInterval(() => {
      this.badges_();
      const key = this.options_.studio()?.key ?? null;
      if (key !== this.light_) this.fit_(true);
    }, 1000);
    this.fit_(false);
    if (this.options_.studio()) {
      this.element.classList.add('is-coming');
      try {
        const { BoardPhotographer } = await import('./board-picture');
        if (this.isGone_) return;
        this.photographer_ = BoardPhotographer;
      } catch (error) {
        console.warn('The clipboard is drawn flat', error);
      }
      this.fit_(true);
      this.element.classList.remove('is-coming');
    }
    this.move_('up');
  }

  /** Turn to a sheet; false when it is not there */
  show(id: string): boolean {
    const page = this.options_.pages.find((p) => p.id === id);
    if (!page || this.page_ === page) return page !== undefined;
    const content = page.take();
    const slot = this.slots_.get(id)!;
    if (!content) return false;
    this.leavePage_();
    this.page_ = page;
    if (content.parentElement !== slot) slot.replaceChildren(content);
    slot.hidden = false;
    const top = this.scroll_.get(id);
    if (top !== undefined) slot.scrollTop = top;
    for (const tab of this.tabs_.querySelectorAll('button')) tab.setAttribute('aria-pressed', String(tab.dataset.cbkPage === id));
    this.badges_();

    return true;
  }

  /** How far each sheet was scrolled, to find it so again */
  scrolled(): ReadonlyMap<string, number> {
    this.keepScroll_();

    return this.scroll_;
  }

  setScrolled(places: ReadonlyMap<string, number>): void {
    for (const [id, top] of places) this.scroll_.set(id, top);
    if (this.page_ && this.scroll_.get(this.page_.id)) this.slots_.get(this.page_.id)!.scrollTop = this.scroll_.get(this.page_.id)!;
  }

  /** Down it goes; the sheets are free for use elsewhere at once, a copy of the picture sinks out of view */
  lower(isInstant = false): void {
    if (this.isGone_) return;
    this.isGone_ = true;
    window.removeEventListener('resize', this.onResize_);
    if (this.timer_ !== null) window.clearInterval(this.timer_);
    this.keepScroll_();
    const image = this.sheet_.cloneNode(true) as HTMLElement;
    const top = this.page_ ? (this.scroll_.get(this.page_.id) ?? 0) : 0;
    this.leavePage_();
    this.photographer_ = null;
    const sinking = isInstant ? null : this.move_('down');
    if (!sinking) {
      this.element.remove();

      return;
    }
    // Names must not be there twice while the copy is on its way down
    for (const el of image.querySelectorAll('[id], [name], [data-cbk-page], [data-field-object]'))
      for (const a of ['id', 'name', 'data-cbk-page', 'data-field-object']) el.removeAttribute(a);
    image.inert = true;
    this.sheet_.replaceWith(image);
    const shown = image.querySelector<HTMLElement>('.held-page:not([hidden])');
    if (shown) shown.scrollTop = top;
    this.element.inert = true;
    this.element.setAttribute('aria-hidden', 'true');
    this.element.removeAttribute('data-held');
    this.element.removeAttribute('role');
    const gone = (): void => this.element.remove();
    sinking.onfinish = gone;
    sinking.oncancel = gone;
  }

  private leavePage_(): void {
    if (!this.page_) return;
    this.keepScroll_();
    this.page_.leave?.();
    this.slots_.get(this.page_.id)!.hidden = true;
    this.page_ = null;
  }

  private keepScroll_(): void {
    if (this.page_) this.scroll_.set(this.page_.id, this.slots_.get(this.page_.id)!.scrollTop);
  }

  private badges_(): void {
    for (const [i, tab] of [...this.tabs_.querySelectorAll('button')].entries()) {
      const badge = this.options_.pages[i].badge?.();
      if (badge) tab.dataset.badge = badge;
      else delete tab.dataset.badge;
    }
  }

  /** Lay board, sheet and tabs out for this screen, with a new picture where there is a scene to take it in */
  private fit_(isPictured: boolean): void {
    if (this.isGone_) return;
    const { height, left, top, tabs } = boardPlace(window.innerWidth, window.innerHeight);
    const width = Math.round(height * ASPECT);
    let { sheet, board } = flatQuads(width, height);
    const studio = isPictured && this.photographer_ ? this.options_.studio() : null;
    let picture: BoardPicture | null = null;
    if (studio && this.photographer_) {
      try {
        picture = boardPhoto(studio, height, this.photographer_);
      } catch (error) {
        console.warn('The clipboard is drawn flat', error);
      }
    }
    this.canvas_?.remove();
    this.canvas_ = picture ? picture.canvas : null;
    if (picture) {
      ({ sheet, board } = picture);
      // A quick reopen can overlap the old board's exit animation.
      if (picture.canvas.isConnected) {
        const copy = picture.canvas.cloneNode() as HTMLCanvasElement;
        copy.getContext('2d')?.drawImage(picture.canvas, 0, 0);
        picture.canvas.replaceWith(copy);
      }
      picture.canvas.setAttribute('aria-hidden', 'true');
      this.lift_.prepend(picture.canvas);
    }
    this.light_ = studio?.key ?? this.options_.studio()?.key ?? null;
    this.lift_.querySelector<HTMLElement>('.held-flat')!.hidden = picture !== null && picture !== undefined;
    Object.assign(this.lift_.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    const [w, h] = quadSize(sheet);
    Object.assign(this.sheet_.style, { width: `${w}px`, height: `${h}px`, transform: quadMatrix(w, h, sheet) });
    // The tabs stand out from between the sheets, past the edge of the board
    const past = Math.max(board[1][0] - sheet[1][0], board[2][0] - sheet[2][0]);
    this.element.style.setProperty('--held-tab', `${Math.round(tabs + past)}px`);
    this.element.style.setProperty('--held-edge', `${Math.round(left + width + EDGE - window.innerWidth)}px`);
    this.element.style.setProperty('--held-past', `${Math.round(past)}px`);
    this.element.style.setProperty('--held-paper', picture ? picture.paper : '#f1f0eb');
    this.element.style.setProperty('--held-text', `${(Math.min(20, Math.max(16, h * 0.0246)) / 16).toFixed(3)}rem`);
  }

  private move_(way: 'up' | 'down'): Animation | null {
    if (prefersReducedMotion() || typeof this.lift_.animate !== 'function') return null;
    // Solid all the way, from below the edge of the screen
    const low = { transform: 'translate(2%, 103%) rotate(4deg)' };
    const high = { transform: 'none' };

    return this.lift_.animate(way === 'up' ? [low, high] : [high, low], {
      duration: way === 'up' ? MOVE_MS : 180,
      easing: way === 'up' ? 'cubic-bezier(0.16, 0.84, 0.3, 1)' : 'ease-in',
      fill: way === 'up' ? 'none' : 'forwards',
    });
  }
}
