/**
 * @file field-view - The full-screen field view of a mission: free look, names, key hints, no frame
 * @description Lies over the 3D site while a mission has `isFieldImmersive` on. The site tab says what the pointer is on and
 * what the hotspots are; this decides how the player looks around and what is outlined and named.
 */

import { displayPreferences, prefersReducedMotion } from '@app/game-menu/display-preferences';
import { FreeLook } from '@app/site3d/interaction/free-look';
import { litThings } from '@app/site3d/interaction/highlight';
import { PartMenu } from '@app/site3d/interaction/menu';
import { HintClock, type HintContext, hintsFor, MOST_HINTS, situationOf, spreadTags } from './hints';
import { verbOf } from './kit-things';
import { partsOf, partsWithCords, targetKey } from './site3d-map';
import type { Site3dStage } from './site3d-stage';
import './field-view.css';
import './field-windows.css';

export const FIELD_CLASS = 'field-immersive';
const HELD_CLASS = 'field-held';
/** The name of a new place stays this long */
const PLACE_MS = 4500;
/** The thing a step needs is outlined this long, once */
const PULSE_MS = 1800;
const CLOSEUP = 'dialog[open] #part-closeup-modal';
/** Somebody speaks: the player goes on looking around, and a click goes on to the next line */
const TALK = '.dialog-overlay--field';
/** Old windows and questions that need the cursor */
const NEEDS_CURSOR = '.dialog-overlay:not(.dialog-overlay--field), .draggable-box, #tent-confirm-box';

export interface FieldViewOptions {
  /** Fills the screen; the marks go in here */
  panel: HTMLElement;
  /** The picture with its hotspots */
  stage: HTMLElement;
  scene: Site3dStage;
  /** The site is in front (not a paper, not another tab) */
  isShown: () => boolean;
  /** The key in the scene of each hotspot, by id */
  keys: () => ReadonlyMap<string, string | null>;
  /** Everything to read in this mission, and where it is */
  papers: () => ReadonlyArray<{ label: string; where: string; open: () => void }>;
  /** Key in the scene of the thing that the first open step works with; null when it names none */
  needed: () => string | null;
  /** Take the radio with its channels, to ask somebody for a report */
  callOut: () => void;
}

interface Thing {
  id: string;
  name: string;
  el: Element;
}

/** What the player holds beside or over the scene; Tab stays inside it */
const HELD_THINGS = '.held-board[data-held], .fnp:not([hidden]), .radio-panel:not([hidden])';
const FOCUSABLE = 'button:not(:disabled), a[href], summary, input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

const isTyping = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input, textarea, select'));

const isTalking = (): boolean => document.querySelector(TALK) !== null;

/** A press and release on the line that is spoken: it decides itself if it has been up long enough */
function nextLine(): void {
  const line = document.querySelector(TALK);
  for (const type of ['mousedown', 'mouseup']) line?.dispatchEvent(new MouseEvent(type, { cancelable: true, view: window }));
}

export class FieldView {
  private readonly root_ = document.createElement('div');
  private readonly look_: FreeLook;
  private readonly clock_ = new HintClock(performance.now());
  private readonly abort_ = new AbortController();
  private pointed_: { id: string | null; by: 'pointer' | 'focus' | null } = { id: null, by: null };
  private closeupPointed_: Element | null = null;
  /** Hotspots that were seen when the camera was still last */
  private inView_: string[] = [];
  private isAll_ = false;
  private held_: string | null = null;
  private place_ = '';
  private placeLeft_ = 0;
  private frame_ = 0;
  private last_ = 0;
  private checked_ = 0;
  private isBusy_ = false;
  private isTouch_ = false;
  private hasMouse_ = false;
  /** This press took the cursor, so its click is not for the thing under the dot */
  private isTaking_ = false;
  private hintsKey_ = '';
  private arePapersOpen_ = false;
  private namesKey_ = '';
  /** The dot is on this hotspot */
  private aimed_: string | null = null;
  private pulsing_: { key: string; until: number } | null = null;
  private readonly pulsed_ = new Set<string>();
  private suppressMenuUntil_ = 0;
  /** What the open menu is about */
  private menuFor_: string | null = null;

  constructor(private readonly options_: FieldViewOptions) {
    const { panel, stage, scene } = options_;
    this.root_.className = 'fv';
    this.root_.innerHTML =
      '<div class="fv-names" aria-hidden="true"></div><div class="fv-dot" aria-hidden="true"></div><p class="fv-ask" aria-hidden="true">Click to look around</p>' +
      '<div class="fv-place" role="status"></div><div class="fv-foot"><div class="fv-papers" role="group" aria-label="Documents"></div><div class="fv-kit" role="group" aria-label="Field kit"></div><div class="fv-hints" role="group" aria-label="Keys"></div></div>';
    panel.append(this.root_);
    document.documentElement.classList.add(FIELD_CLASS);
    scene.useSteer(prefersReducedMotion);
    scene.softenOutline(true);
    this.look_ = new FreeLook({
      el: stage,
      turn: (yaw, pitch) => {
        // The thing that had keyboard focus is behind the player now
        if (stage.contains(document.activeElement)) (document.activeElement as SVGElement).blur();
        scene.look(yaw, pitch);
      },
      settings: () => ({ speed: displayPreferences.prefs.lookSpeed, isInverted: displayPreferences.prefs.invertLook }),
      changed: () => this.update_(performance.now()),
    });
    this.listen_();
    // The click on Start is still good for hiding the cursor
    if (navigator.userActivation?.isActive) this.look_.want();
    this.frame_ = requestAnimationFrame((t) => this.tick_(t));
  }

  /** The cursor is hidden and the mouse turns the head */
  get isLooking(): boolean {
    return this.look_.isOn;
  }

  /** Free look is the way to look around here, so dragging must not turn the view */
  get ownsMouse(): boolean {
    return this.canLook_;
  }

  /** The cursor or the keyboard is on this hotspot now */
  point(id: string | null, by: 'pointer' | 'focus' | null): void {
    this.pointed_ = { id, by };
  }

  /** The hotspots were placed; `isStill` when what is seen of them is known */
  placed(isStill: boolean): void {
    if (!isStill) {
      return;
    }
    this.inView_ = this.things_()
      .filter(({ el }) => {
        const box = el.querySelector('.pp-hit-path')?.getBoundingClientRect();

        return !!box && box.width > 1 && box.height > 1;
      })
      .map((t) => t.id);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame_);
    this.abort_.abort();
    this.look_.dispose();
    this.options_.scene.useSteer(null);
    this.options_.scene.softenOutline(false);
    this.root_.remove();
    document.documentElement.classList.remove(FIELD_CLASS, HELD_CLASS);
  }

  private get canLook_(): boolean {
    return displayPreferences.prefs.lookAround === 'free' && !this.isTouch_ && FreeLook.supported();
  }

  private listen_(): void {
    const { stage } = this.options_;
    const signal = this.abort_.signal;
    window.addEventListener('pointerdown', (ev) => this.press_(ev), { capture: true, signal });
    window.addEventListener('pointerup', (ev) => ev.isTrusted && !(ev.target as Element).closest?.('.fv') && this.gesture_(), { capture: true, signal });
    window.addEventListener('pointermove', (ev) => (this.hasMouse_ ||= ev.pointerType === 'mouse'), { capture: true, passive: true, signal });
    stage.addEventListener('click', (ev) => this.click_(ev), { capture: true, signal });
    stage.addEventListener('mouseup', (ev) => this.rightButton_(ev), { capture: true, signal });
    stage.addEventListener(
      'contextmenu',
      (ev) => {
        // The browser's own event comes after the button; under the hidden cursor it is on nothing
        if (ev.isTrusted && ev.button === 2 && (this.look_.isOn || performance.now() < this.suppressMenuUntil_)) {
          ev.preventDefault();
          ev.stopPropagation();
        }
        this.clock_.progress(performance.now());
      },
      { capture: true, signal }
    );
    window.addEventListener('keydown', (ev) => this.keyDown_(ev), { capture: true, signal });
    window.addEventListener('keyup', (ev) => ev.key === 'Tab' && this.showAll_(false), { capture: true, signal });
    window.addEventListener('blur', () => this.showAll_(false), { signal });
    document.addEventListener(
      'pointerover',
      (ev) => {
        this.closeupPointed_ = (ev.target as Element).closest?.('#pcu-overlay [data-target]') ?? null;
      },
      { signal }
    );
    document.addEventListener(
      'field:held',
      (ev) => {
        this.held_ = (ev as CustomEvent<{ item: string | null }>).detail?.item ?? null;
        // Tab moves the focus in what is held
        if (this.held_) this.isAll_ = false;
        document.documentElement.classList.toggle(HELD_CLASS, this.held_ !== null);
        this.clock_.progress(performance.now());
        // The next frame updates the view: when the notebook goes, the clipboard may say in a moment that it is still up
      },
      { signal }
    );
    document.addEventListener('field:channels', () => this.options_.callOut(), { signal });
    this.root_.addEventListener(
      'click',
      (ev) => {
        const button = (ev.target as Element).closest<HTMLElement>('[data-does]');
        const does = button?.dataset.does;
        if (does === 'look') this.look_.enter();
        else if (does === 'documents') this.openPapers_(!this.arePapersOpen_);
        else if (does === 'paper') {
          this.openPapers_(false);
          this.options_.papers()[Number(button?.dataset.paper)]?.open();
        } else if (does) this.open_(does);
      },
      { signal }
    );
  }

  private press_(ev: PointerEvent): void {
    this.isTouch_ = ev.pointerType === 'touch';
    this.isTaking_ = false;
    const target = ev.target as Element;
    if (!ev.isTrusted || ev.button !== 0 || this.look_.isOn || this.isBusy_ || this.held_ || !this.canLook_) {
      return;
    }
    if (this.options_.stage.contains(target) && !target.closest('.pp-hotspot')) {
      this.isTaking_ = true;
      this.look_.enter();
    }
  }

  /** Browsers hide the cursor only soon after a click or key: use each one, so that nobody has to click into the picture first */
  private gesture_(): void {
    if (this.canLook_) {
      this.look_.want();
      // What the click opened may need the cursor
      this.checked_ = 0;
    }
  }

  private open_(item: string): void {
    this.clock_.progress(performance.now());
    document.dispatchEvent(new CustomEvent('field:open', { detail: { item } }));
  }

  private openPapers_(isOpen: boolean): void {
    this.arePapersOpen_ = isOpen && this.options_.papers().length > 0;
    this.update_(performance.now());
    this.root_.querySelector<HTMLElement>(this.arePapersOpen_ ? '[data-does="paper"]' : '[data-does="documents"]')?.focus({ preventScroll: true });
  }

  private showAll_(isAll: boolean): void {
    if (this.isAll_ === isAll) {
      return;
    }
    this.isAll_ = isAll;
    if (isAll) this.clock_.need(performance.now());
    this.update_(performance.now());
  }

  private keyDown_(ev: KeyboardEvent): void {
    if (ev.ctrlKey || ev.altKey || ev.metaKey || !this.options_.isShown() || PartMenu.isOpen()) {
      return;
    }
    if (ev.key === 'Escape' && this.look_.takesEscape) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      this.look_.leave();

      return;
    }
    const hasWindow = document.querySelector('dialog[open]') !== null;
    if (ev.isTrusted && this.hasMouse_ && (ev.key === ' ' || ev.key === 'Enter') && isTalking()) this.gesture_();
    if (this.held_ && ev.key === 'Tab' && !hasWindow) {
      this.nextIn_([...document.querySelectorAll<HTMLElement>(HELD_THINGS)], ev);

      return;
    }
    // The log is the one window with no Escape of its own
    const log = document.querySelector<HTMLElement>('#ops-log-modal-close');
    if (ev.key === 'Escape' && !hasWindow && log?.checkVisibility()) {
      ev.preventDefault();
      ev.stopPropagation();
      log.click();

      return;
    }
    if (isTyping(ev.target)) {
      return;
    }
    const item = ({ c: 'clipboard', n: 'notebook', r: 'radio' } as Record<string, string>)[ev.key.toLowerCase()];
    if (item && !hasWindow) {
      // Only this asks for it: the things themselves listen for the same keys further down, and would put it away again
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.repeat) this.open_(item);

      return;
    }
    const closeup = document.querySelector(CLOSEUP);
    // A window that closed a moment ago is no reason any more
    this.isBusy_ = this.findBusy_();
    // While somebody speaks there is nothing to go to, and Tab would leave the page: that pauses the mission
    if (ev.key === 'Tab' && isTalking() && !this.isBusy_ && !this.held_) {
      ev.preventDefault();

      return;
    }
    if (this.held_ || ((this.isBusy_ || isTalking()) && !closeup)) {
      return;
    }
    if (ev.key === 'Escape' && this.arePapersOpen_) {
      ev.preventDefault();
      ev.stopPropagation();
      this.openPapers_(false);

      return;
    }
    if (ev.key === 'Tab') {
      // A tap goes on to the next thing, as everywhere; held, or while looking around, it only shows
      if (ev.repeat || this.look_.isOn) ev.preventDefault();
      else this.nextIn_(closeup ? [closeup.closest('dialog')!] : [this.options_.stage, ...document.querySelectorAll<HTMLElement>('.fv')], ev);
      this.showAll_(true);
    }
  }

  /** Tab goes round inside these: from the last button it would leave the page, and that pauses the mission */
  private nextIn_(holders: HTMLElement[], ev: KeyboardEvent): void {
    const items = holders
      .flatMap((holder) => [...holder.querySelectorAll<HTMLElement>(FOCUSABLE)])
      .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      // The arrow keys choose within a group of round buttons; Tab stops at the chosen one, or else the first
      .filter((el, _, all) => {
        if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) return true;
        const group = all.filter((o): o is HTMLInputElement => o instanceof HTMLInputElement && o.type === 'radio' && o.name === el.name);

        return el === (group.find((o) => o.checked) ?? group[0]);
      });
    ev.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = ev.shiftKey ? (at < 0 ? items.length : at) - 1 : at + 1;
    items[(next + items.length) % items.length]?.focus();
  }

  /** While the cursor is hidden a click is on the stage itself: it goes to the thing under the dot */
  private click_(ev: MouseEvent): void {
    if (!ev.isTrusted) {
      return;
    }
    this.clock_.progress(performance.now());
    if (this.look_.isOn || this.isTaking_) {
      ev.stopPropagation();
      ev.preventDefault();
      if (isTalking()) nextLine();
      else if (!this.isTaking_) this.pass_('click');
      this.isTaking_ = false;
    }
  }

  private rightButton_(ev: MouseEvent): void {
    if (ev.button !== 2 || !this.look_.isOn || !ev.isTrusted) {
      return;
    }
    this.suppressMenuUntil_ = performance.now() + 400;
    this.pass_('contextmenu');
  }

  private pass_(type: 'click' | 'contextmenu'): void {
    const el = this.things_().find((t) => t.id === this.aimed_)?.el;
    if (!el) {
      return;
    }
    const box = this.options_.stage.getBoundingClientRect();
    el.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window,
        button: type === 'click' ? 0 : 2,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
      })
    );
    this.isBusy_ = this.findBusy_();
    this.update_(performance.now());
  }

  private things_(): Thing[] {
    return [...this.options_.stage.querySelectorAll('.pp-hotspot[data-hotspot]')].map((el) => ({
      id: el.getAttribute('data-hotspot')!,
      name: el.getAttribute('aria-label') ?? '',
      el,
    }));
  }

  /** Something besides the site needs the cursor */
  private findBusy_(): boolean {
    if (document.querySelector('dialog[open]') || PartMenu.isOpen()) {
      return true;
    }

    return [...document.querySelectorAll<HTMLElement>(NEEDS_CURSOR)].some((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
  }

  private tick_(now: number): void {
    this.frame_ = requestAnimationFrame((t) => this.tick_(t));
    if (now - this.checked_ > 100) {
      this.checked_ = now;
      this.isBusy_ = this.findBusy_();
      this.readPlace_();
    }
    this.update_(now);
    if (!this.isBusy_ && !this.held_) this.placeLeft_ -= Math.min(100, now - this.last_);
    this.last_ = now;
  }

  private readPlace_(): void {
    const text = document.querySelector('#tent-location-text')?.textContent?.trim() ?? '';
    const trips = document.querySelector('#tent-trips')?.textContent?.trim() ?? '';
    if (text !== this.place_) {
      this.place_ = text;
      this.placeLeft_ = PLACE_MS;
    }
    const el = this.root_.querySelector('.fv-place')!;
    const line = trips ? `Trips outside ${trips.replace('/', ' of ')}` : '';
    if (el.getAttribute('data-now') !== `${text}|${line}`) {
      el.setAttribute('data-now', `${text}|${line}`);
      const name = document.createElement('strong');
      name.textContent = text;
      const more = document.createElement('span');
      more.textContent = line;
      el.replaceChildren(name, more);
    }
  }

  private update_(now: number): void {
    const { scene, panel, stage } = this.options_;
    const closeup = document.querySelector<HTMLElement>(CLOSEUP);
    const isShown = this.options_.isShown();
    const needsCursor = this.isBusy_ || this.held_ !== null || !isShown;
    if (this.look_.isOn && (needsCursor || displayPreferences.prefs.lookAround === 'drag')) this.look_.pause();
    else if (this.look_.isWaiting && !needsCursor && this.canLook_) this.look_.resume();
    const home = closeup?.querySelector<HTMLElement>('.pp-stage-box') ?? panel;
    if (this.root_.parentElement !== home) home.append(this.root_);
    this.root_.classList.toggle('is-closeup', closeup !== null);

    const isLocked = this.look_.isOn;
    const isTalk = isTalking();
    this.aimed_ = isLocked && !needsCursor && !isTalk ? this.idOf_(scene.aim()) : null;
    const main = closeup ? this.nameCloseup_(closeup) : this.nameSite_(isLocked, needsCursor);
    const hasClick = !closeup && main !== null;
    const act = hasClick
      ? this.things_()
          .find((t) => t.id === main)
          ?.el.getAttribute('data-action')
      : null;
    const context: HintContext = {
      canLook: this.canLook_,
      isLooking: isLocked,
      isHeld: this.held_ !== null,
      isMenu: PartMenu.isOpen() || ((this.isBusy_ || isTalk) && !closeup),
      isCloseup: closeup !== null,
      isShowingAll: this.isAll_,
      main: main === null ? null : act === 'go-outside' ? 'Go outside' : act === 'go-inside' ? 'Go inside' : (verbOf(act) ?? 'Look closer'),
    };
    this.clock_.see(situationOf(context), now);
    this.drawHints_(context);
    const areHintsShown = this.isAll_ || this.clock_.isShown(now);
    const isAsking = !isLocked && !needsCursor && this.canLook_ && !this.isAll_;
    const { classList } = this.root_;
    classList.toggle('has-hints', areHintsShown);
    classList.toggle('has-kit', !closeup && !needsCursor && !isTalk && (this.isAll_ || this.arePapersOpen_ || (areHintsShown && !isLocked)));
    if (closeup || needsCursor || isLocked) this.arePapersOpen_ = false;
    classList.toggle('has-dot', isLocked && !needsCursor && !isTalk);
    classList.toggle('is-on', this.aimed_ !== null);
    classList.toggle('is-asking', isAsking && areHintsShown && main === null);
    classList.toggle('has-place', !closeup && !needsCursor && this.place_ !== '' && (this.isAll_ || this.placeLeft_ > 0));
    stage.classList.toggle('is-looking', isLocked);
  }

  private idOf_(key: string | null): string | null {
    if (key) {
      for (const [id, k] of this.options_.keys()) if (k === key) return id;
    }

    return null;
  }

  private nameSite_(isLocked: boolean, needsCursor: boolean): string | null {
    const { scene, keys } = this.options_;
    // A menu keeps the thing it is about lit
    const isQuiet = this.held_ !== null || isTalking() || (needsCursor && !PartMenu.isOpen());
    const lit = isQuiet
      ? { main: null, all: [] }
      : litThings({
          isLocked,
          underDot: this.aimed_,
          underCursor: PartMenu.isOpen() ? this.menuFor_ : this.pointed_.by === 'pointer' ? this.pointed_.id : null,
          focused: this.pointed_.by === 'focus' ? this.pointed_.id : null,
          isShowingAll: this.isAll_,
          inView: this.inView_,
        });
    const map = keys();
    // The cord of the thing pointed at counts as the thing, so it lights up too
    const pointed = lit.all.flatMap((id) => (id === lit.main ? partsWithCords : partsOf)(map.get(id) ?? null));
    this.light_([...new Set([...pointed, ...(isQuiet ? [] : this.pulse_())])]);
    if (!PartMenu.isOpen()) this.menuFor_ = lit.main;
    const things = this.things_();
    this.drawNames_(
      lit.all.flatMap((id) => things.find((t) => t.id === id) ?? []),
      lit.main,
      // The menu has the name as its title
      scene.isBusy() || PartMenu.isOpen() ? null : isLocked && !this.isAll_
    );

    return lit.main;
  }

  private nameCloseup_(dialog: HTMLElement): string | null {
    const points = [...dialog.querySelectorAll('#pcu-overlay [data-target]')];
    const focused = document.activeElement?.closest?.('#pcu-overlay [data-target]:focus-visible') ?? null;
    const main = this.closeupPointed_?.isConnected ? this.closeupPointed_ : focused;
    const idOf = (el: Element): string => `${el.getAttribute('data-sel')}|${el.getAttribute('data-target')}`;
    const seen = this.isAll_ ? points.filter((el) => el.getBoundingClientRect().width > 2) : [];
    const all = [...new Map([...(main ? [main] : []), ...seen].map((el) => [idOf(el), el])).values()];
    // Without Tab the close-up lights what it is on by itself
    if (this.isAll_) this.light_([...new Set(all.flatMap((el) => partsWithCords(targetKey(el.getAttribute('data-sel') ?? '', el.getAttribute('data-target') ?? undefined))))]);
    this.drawNames_(
      all.map((el) => ({ id: idOf(el), name: el.getAttribute('data-label') ?? '', el })),
      main && idOf(main),
      false
    );

    return main && idOf(main);
  }

  /** The thing of the step, for one short time in the mission and only while the player can see it */
  private pulse_(): string[] {
    const now = performance.now();
    if (this.pulsing_ && now < this.pulsing_.until) return partsOf(this.pulsing_.key);
    this.pulsing_ = null;
    const key = this.options_.needed();
    if (!key || this.pulsed_.has(key) || this.options_.scene.isBusy()) return [];
    const id = this.idOf_(key);
    if (id === null || !this.inView_.includes(id)) return [];
    this.pulsed_.add(key);
    this.pulsing_ = { key, until: now + PULSE_MS };

    return partsOf(key);
  }

  private light_(parts: string[]): void {
    const { scene } = this.options_;
    if (scene.lit.join() !== parts.join()) scene.highlight(parts);
  }

  /** `isAtDot` puts the main name under the dot; null hides all of them (a walk) */
  private drawNames_(things: Thing[], main: string | null, isAtDot: boolean | null): void {
    const box = this.root_.querySelector<HTMLElement>('.fv-names')!;
    const list = isAtDot === null ? [] : things;
    const key = list.map((t) => `${t.id}:${t.name}:${t.id === main}`).join();
    if (key !== this.namesKey_ || box.childElementCount !== list.length) {
      this.namesKey_ = key;
      box.replaceChildren(
        ...list.map((t) => {
          const tag = document.createElement('span');
          tag.textContent = t.name;
          tag.className = t.id === main ? 'fv-name is-main' : 'fv-name';

          return tag;
        })
      );
    }
    if (list.length === 0) {
      return;
    }
    const [w, h] = [box.clientWidth, box.clientHeight];
    const frame = box.getBoundingClientRect();
    const scale = frame.width / (w || 1) || 1;
    const tags = [...box.children] as HTMLElement[];
    const wanted = list.map((t, i) => {
      const size = { w: tags[i].offsetWidth, h: tags[i].offsetHeight };
      const areas = [...t.el.querySelectorAll('.pp-hit-path, .pp-region-box')].map((el) => el.getBoundingClientRect()).filter((b) => b.height > 2);
      const top0 = Math.min(...areas.map((b) => b.top));
      const tall = (Math.max(...areas.map((b) => b.bottom)) - top0) / scale;
      const [cx, cy] = [frame.left + frame.width / 2, frame.top + frame.height / 2];
      const isOver = areas.some((b) => cx > b.left - 14 && cx < b.right + 14 && cy > b.top - 14 && cy < b.bottom + 14);
      if (isAtDot && isOver && t.id === main) {
        return { ...size, x: w / 2, y: h / 2 + 26 + size.h };
      }
      const pip = (t.el.querySelector('.pp-pip-svg, .pp-marker') ?? t.el).getBoundingClientRect();
      const x = (pip.left + pip.width / 2 - frame.left) / scale;
      // Above a small thing, in the middle of a large one
      const top = areas.length > 0 && tall < h * 0.35 ? top0 : pip.top + pip.height / 2;

      return { ...size, x, y: (top - frame.top) / scale - 8 };
    });
    spreadTags(wanted, w, h).forEach(([x, y], i) => {
      tags[i].style.transform = `translate(${(x - wanted[i].w / 2).toFixed(1)}px, ${(y - wanted[i].h).toFixed(1)}px)`;
    });
  }

  private drawHints_(context: HintContext): void {
    const hints = hintsFor(context).slice(0, MOST_HINTS);
    const papers = this.options_.papers();
    if (papers.length === 0) this.arePapersOpen_ = false;
    const key = JSON.stringify([hints, papers, this.arePapersOpen_]);
    if (key === this.hintsKey_) {
      return;
    }
    this.hintsKey_ = key;
    const row = (cap: string, text: string, does?: string): HTMLElement => {
      const el = document.createElement(does ? 'button' : 'span');
      el.className = 'fv-hint';
      if (does) {
        el.dataset.does = does;
        (el as HTMLButtonElement).type = 'button';
      }
      if (cap) {
        const k = document.createElement('kbd');
        k.textContent = cap;
        el.append(k);
      }
      el.append(text);

      return el;
    };
    const toggle = row('', 'Where is it?', 'documents');
    toggle.setAttribute('aria-expanded', String(this.arePapersOpen_));
    const choices = this.arePapersOpen_
      ? papers.map(({ label, where }, i) => {
          const el = row('', label, 'paper');
          const place = document.createElement('small');
          place.textContent = where;
          el.append(place);
          el.dataset.paper = String(i);

          return el;
        })
      : [];
    this.root_.querySelector('.fv-hints')!.replaceChildren(...hints.map((h) => row(h.key, h.text, h.does)));
    this.root_.querySelector('.fv-kit')!.replaceChildren(...(papers.length > 0 ? [toggle] : []));
    this.root_.querySelector('.fv-papers')!.replaceChildren(...choices);
  }
}
