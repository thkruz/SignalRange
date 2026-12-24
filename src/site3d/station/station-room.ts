import clipboardJpg from '@app/assets/images/ui/field-kit/clipboard.jpg';
import documentsJpg from '@app/assets/images/ui/field-kit/documents.jpg';
import radioJpg from '@app/assets/images/ui/field-kit/radio.jpg';
import { cctvConditions } from '@app/cctv/cctv-conditions';
import type { CctvReading } from '@app/cctv/cctv-monitor';
import type { CctvSite } from '@app/cctv/cctv-sites';
import type { IndoorScene } from '@app/cctv/indoor/indoor-scene';
import { HOME, SEAT, SPOTS } from '@app/cctv/indoor/spots';
import { needHardware3d, PictureQuality } from '@app/cctv/picture-quality';
import type { CctvScene } from '@app/cctv/scene/cctv-scene';
import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { prefersReducedMotion } from '@app/game-menu/display-preferences';
import { Logger } from '@app/logging/logger';
import { type MissionItem, missionItemBridge } from '@app/pages/mission-control/tabs/field-kit';
import { MinimalHud } from '@app/presentation/minimal-hud/minimal-hud';
import { PerspectiveCamera, Vector3 } from 'three';
import { nextSeat, type Seat, type SeatEvent } from './seat';
import './station-room.css';
import { type Tag, tagsFrom } from './tags';

const READOUT_MS = 250;
const LOOK_ACROSS = 1.6;
const HEAVY_ICE_DB = 3;
/** A press that moves further than this looks around; a shorter one is a click */
const CLICK_PX = 6;
/** Where a click looks for a cable, in pixels: the point itself, then a ring around it */
const CLICK_REACH = [[0, 0], ...Array.from({ length: 8 }, (_, i) => [5 * Math.cos((i * Math.PI) / 4), 5 * Math.sin((i * Math.PI) / 4)])];
const FADE_MS = 250;
const LOAD_LIMIT_MS = 60_000;
/** Everything the room hides. Hidden things must not take the keyboard. */
const COMPUTER = '#mission-command-bar-mount, .app-shell-main, #timeline-deck-container, header.header, footer.footer, #kt-embed-host';
/** Windows that lie over the room and have the keyboard to themselves */
const OVER_THE_ROOM = 'dialog[open], .dialog-overlay';

const PAPERS: readonly { item: MissionItem; name: string; picture: string }[] = [
  { item: 'brief', name: 'Mission brief', picture: documentsJpg },
  { item: 'checklist', name: 'Checklist', picture: clipboardJpg },
  { item: 'dialog-history', name: 'Messages', picture: radioJpg },
];

export interface StationRoomOptions {
  onPause?: () => void;
}

/**
 * The rooms of a station around the player, full screen over the computer. The computer goes on running under it
 * and keeps its state. While the player sits, nothing is drawn: the models stay loaded, the pictures shrink to nothing.
 */
export class StationRoom {
  readonly el: HTMLElement;
  /** On the computer's command bar */
  readonly standButton: HTMLButtonElement;
  private canvas_ = document.createElement('canvas');
  private readonly tagLayer_: HTMLElement;
  private readonly spotButtons_: HTMLButtonElement[];
  private readonly paperButtons_: HTMLButtonElement[];
  private readonly note_: HTMLElement;
  private readonly cableName_: HTMLElement;
  private readonly hud_: MinimalHud;
  private readonly quality_ = new PictureQuality();
  private readonly eye_ = new PerspectiveCamera();
  private readonly covered_ = new Set<HTMLElement>();
  private seat_: Seat = 'seated';
  private scene_: CctvScene | null = null;
  private rooms_: IndoorScene | null = null;
  private tags_: { tag: Tag; button: HTMLButtonElement }[] = [];
  private tagsOf_ = '';
  private size_ = { width: 0, height: 0 };
  private frame_ = 0;
  private lastDrawMs_ = 0;
  private lastFrameMs_ = 0;
  private lastReadoutMs_ = 0;
  private didJustDraw_ = false;
  private isDisposed_ = false;
  private standUpMs_ = 0;
  private focusBefore_: HTMLElement | null = null;

  constructor(
    host: HTMLElement,
    private readonly site_: CctvSite,
    private readonly read_: () => CctvReading,
    { onPause }: StationRoomOptions = {}
  ) {
    this.el = document.createElement('section');
    this.el.className = 'station-room';
    this.el.tabIndex = -1;
    this.el.setAttribute('aria-label', 'Operations rooms');
    this.el.innerHTML = html`
      <div class="station-room-tags" aria-hidden="true"></div>
      <div class="station-room-papers">
        ${PAPERS.map(({ item, name, picture }) => `<button type="button" class="station-room-paper" data-item="${item}"><img src="${picture}" alt="" draggable="false" /><span>${name}</span></button>`).join('')}
      </div>
      <nav class="station-room-spots" aria-label="Places to go">
        ${SPOTS.map(({ id, name }) => `<button type="button" class="station-room-spot" data-spot="${id}">${id === SEAT ? 'Sit down at the computer' : name}</button>`).join('')}
      </nav>
      <p class="station-room-cable" hidden></p>
      <p class="station-room-note" role="status"></p>
    `;
    this.el.prepend(this.canvas_);
    this.tagLayer_ = qs('.station-room-tags', this.el);
    this.note_ = qs('.station-room-note', this.el);
    this.cableName_ = qs('.station-room-cable', this.el);
    this.spotButtons_ = [...this.el.querySelectorAll<HTMLButtonElement>('[data-spot]')];
    this.paperButtons_ = [...this.el.querySelectorAll<HTMLButtonElement>('[data-item]')];
    for (const button of this.spotButtons_) button.addEventListener('click', () => this.goTo(button.dataset.spot ?? HOME));
    for (const button of this.paperButtons_) button.addEventListener('click', () => missionItemBridge.open(button.dataset.item as MissionItem));
    this.hud_ = new MinimalHud(this.el, { onPause, scene: 'room' });
    this.standButton = document.createElement('button');
    this.standButton.type = 'button';
    this.standButton.className = 'stand-up-button';
    this.standButton.textContent = 'Stand up';
    this.standButton.addEventListener('click', () => void this.standUp());
    this.watchCanvas_();
    document.addEventListener('keydown', this.onKey_);
    host.append(this.el);
    this.show_();
  }

  get seat(): Seat {
    return this.seat_;
  }

  /** Get up and look at the room. False, and the player stays at the computer, when the room has no picture. */
  async standUp(isArriving = false): Promise<boolean> {
    if (this.seat_ !== 'seated' || this.isDisposed_) return false;
    this.focusBefore_ = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.standUpMs_ = performance.now();
    const isFirst = !this.scene_;
    this.move_('stand-up');
    try {
      await this.load_();
    } catch (error) {
      if (this.isDisposed_) return false;
      Logger.warn(`The operations room has no picture: ${error instanceof Error ? error.message : String(error)}`);
      this.unload_();
      this.standButton.title = 'The room cannot be shown on this computer';
      this.move_('failed');
      return false;
    }
    // Disposed, or the graphics were lost, while loading
    if (this.isDisposed_ || this.seat !== 'opening') return false;
    this.rooms_?.walk.go(isArriving ? HOME : SEAT, true);
    this.lastDrawMs_ = performance.now();
    this.syncReadouts_();
    this.draw_(0);
    this.move_('ready');
    if (!isArriving) this.rooms_?.walk.go(HOME, prefersReducedMotion());
    this.syncSpot_();
    this.el.focus({ preventScroll: true });
    performance.measure(isFirst ? 'station-room:first' : 'station-room:return', { start: this.standUpMs_, end: performance.now() });
    this.frame_ = requestAnimationFrame(this.tick_);

    return true;
  }

  async sitDown(): Promise<void> {
    if (this.seat_ !== 'standing') return;
    this.move_('sit-down');
    const walk = this.rooms_?.walk;
    const isStill = prefersReducedMotion();
    walk?.go(SEAT, isStill);
    this.syncSpot_();
    if (!isStill) {
      while (this.seat === 'sitting' && walk?.isWalking) await new Promise(requestAnimationFrame);
      for (const el of this.covered_) el.classList.remove('is-under-room');
      this.el.classList.add('is-fading');
      await new Promise((done) => setTimeout(done, FADE_MS));
    }
    if (this.isDisposed_) return;
    this.move_('at-computer');
    const back = this.focusBefore_?.isConnected && this.focusBefore_ !== document.body ? this.focusBefore_ : this.standButton;
    back.focus({ preventScroll: true });
  }

  goTo(spot: string): void {
    if (this.seat_ !== 'standing') return;
    if (spot === SEAT) {
      void this.sitDown();
      return;
    }
    this.rooms_?.walk.go(spot, prefersReducedMotion());
    this.syncSpot_();
  }

  dispose(): void {
    if (this.isDisposed_) return;
    this.isDisposed_ = true;
    cancelAnimationFrame(this.frame_);
    document.removeEventListener('keydown', this.onKey_);
    this.uncover_();
    this.hud_.dispose();
    this.unload_();
    this.standButton.remove();
    this.el.remove();
  }

  private move_(event: SeatEvent): void {
    this.seat_ = nextSeat(this.seat_, event);
    this.show_();
  }

  private show_(): void {
    const isUp = this.seat_ === 'standing' || this.seat_ === 'sitting';
    this.el.dataset.seat = this.seat_;
    this.el.inert = !isUp;
    this.hud_.setActive(isUp);
    this.standButton.disabled = this.seat_ !== 'seated';
    this.standButton.textContent = this.seat_ === 'opening' ? 'Standing up' : 'Stand up';
    if (isUp) {
      this.cover_();
      return;
    }
    this.uncover_();
    this.el.classList.remove('is-fading');
    cancelAnimationFrame(this.frame_);
    if (this.seat_ !== 'seated') return;
    this.size_ = { width: 2, height: 2 };
    this.scene_?.resize(2, 2);
  }

  private cover_(): void {
    for (const el of document.querySelectorAll<HTMLElement>(COMPUTER)) {
      if (el.inert) continue;
      el.inert = true;
      el.classList.add('is-under-room');
      this.covered_.add(el);
    }
  }

  private uncover_(): void {
    for (const el of this.covered_) {
      el.inert = false;
      el.classList.remove('is-under-room');
    }
    this.covered_.clear();
  }

  private async load_(): Promise<void> {
    if (this.scene_ && this.rooms_) return;
    const canvas = this.canvas_;
    let isLate = false;
    const loading = (async () => {
      needHardware3d();
      const { CctvScene: Scene } = await import('@app/cctv/scene/cctv-scene');
      const scene = await Scene.create(canvas, this.site_);
      if (isLate || this.isDisposed_ || canvas !== this.canvas_) {
        scene.dispose();
        return;
      }
      this.scene_ = scene;
      scene.setContactShading(this.quality_.hasContactShading);
      const rooms = await scene.enter();
      if (this.scene_ === scene) this.rooms_ = rooms;
    })();
    let timer = 0;
    const limit = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => {
        isLate = true;
        reject(new Error('loading took too long'));
      }, LOAD_LIMIT_MS);
    });
    await Promise.race([loading, limit]).finally(() => clearTimeout(timer));
  }

  /** Free everything. A canvas whose graphics are gone never draws again, so the next visit gets a new one. */
  private unload_(): void {
    this.rooms_ = null;
    this.scene_?.dispose();
    this.scene_ = null;
    const canvas = document.createElement('canvas');
    this.canvas_.replaceWith(canvas);
    this.canvas_ = canvas;
    this.watchCanvas_();
  }

  private watchCanvas_(): void {
    const canvas = this.canvas_;
    canvas.addEventListener('pointerdown', ({ pointerId }) => canvas.setPointerCapture(pointerId));
    let dragged = 0;
    canvas.addEventListener('pointerdown', () => {
      dragged = 0;
    });
    canvas.addEventListener('click', ({ offsetX, offsetY }) => {
      if (dragged < CLICK_PX) this.nameCable_(offsetX, offsetY);
    });
    canvas.addEventListener('pointermove', ({ buttons, movementX, movementY }) => {
      if (!(buttons & 1) || this.seat_ !== 'standing') return;
      dragged += Math.abs(movementX) + Math.abs(movementY);
      if (dragged >= CLICK_PX) this.leaveCable_();
      const turn = LOOK_ACROSS / Math.max(1, canvas.clientWidth);
      this.rooms_?.walk.look(movementX * turn, movementY * turn);
    });
    canvas.addEventListener('webglcontextlost', () => {
      if (this.isDisposed_ || canvas !== this.canvas_) return;
      Logger.warn('The operations room lost its picture; the player is back at the computer.');
      this.unload_();
      this.move_('lost');
    });
  }

  /** A cable that is clicked lights up, with its name and both its ends beside it */
  private nameCable_(x: number, y: number): void {
    const rooms = this.rooms_;
    if (!rooms || this.seat_ !== 'standing' || rooms.walk.isWalking) return;
    const { clientWidth, clientHeight } = this.canvas_;
    // A thin cable is only a few pixels wide, so a click just beside it counts as well
    let cable: ReturnType<typeof rooms.chooseCable>;
    for (const [dx, dy] of CLICK_REACH) {
      cable = rooms.chooseCable(((x + dx) / Math.max(1, clientWidth)) * 2 - 1, 1 - ((y + dy) / Math.max(1, clientHeight)) * 2);
      if (cable) break;
    }
    if (!cable) {
      this.leaveCable_();
      return;
    }
    const line = (tag: string, text: string): HTMLElement => Object.assign(document.createElement(tag), { textContent: text });
    this.cableName_.replaceChildren(line('strong', cable.name), line('span', cable.from), line('span', cable.to));
    this.cableName_.classList.toggle('is-left', x > clientWidth * 0.7);
    Object.assign(this.cableName_.style, { left: `${x}px`, top: `${Math.min(Math.max(y, 60), clientHeight - 60)}px` });
    this.cableName_.hidden = false;
    this.note_.textContent = `${cable.name} from ${cable.from} to ${cable.to}`;
  }

  private leaveCable_(): void {
    if (this.cableName_.hidden) return;
    this.cableName_.hidden = true;
    this.rooms_?.leaveCable();
  }

  private readonly onKey_ = (event: KeyboardEvent): void => {
    if (this.seat_ !== 'standing' || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    const { target } = event;
    const isElsewhere = target instanceof Element && target !== document.body && !this.el.contains(target);
    if (isElsewhere || document.querySelector(OVER_THE_ROOM)) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') this.rooms_?.walk.step(event.key === 'ArrowRight' ? 1 : -1, prefersReducedMotion());
    else if (event.key === 'Escape' && this.rooms_?.walk.spot.id !== HOME) this.rooms_?.walk.go(HOME, prefersReducedMotion());
    else return; // at the operations room Escape opens the game menu
    event.preventDefault();
    this.syncSpot_();
  };

  private readonly tick_ = (now: number): void => {
    this.frame_ = requestAnimationFrame(this.tick_);
    const hold = now - this.lastFrameMs_;
    this.lastFrameMs_ = now;
    if (this.didJustDraw_ && this.quality_.watch(hold)) this.scene_?.setContactShading(this.quality_.hasContactShading);
    this.didJustDraw_ = false;
    if (now - this.lastReadoutMs_ >= READOUT_MS) this.syncReadouts_();
    const wait = 1000 / (this.quality_.isBest ? 60 : this.quality_.fps);
    if (now - this.lastDrawMs_ < wait - 4) return;
    const dt = Math.min(Math.max(0, now - this.lastDrawMs_) / 1000, 0.2);
    this.lastDrawMs_ = now;
    this.didJustDraw_ = true;
    this.draw_(dt);
  };

  private draw_(dt: number): void {
    if (!this.scene_) return;
    const { width, height } = this.quality_.fit(this.el.clientWidth, this.el.clientHeight);
    if (width !== this.size_.width || height !== this.size_.height) {
      this.size_ = { width, height };
      this.scene_.resize(width, height);
    }
    const { azimuth, elevation, polarization } = this.read_();
    this.scene_.setPose(azimuth, elevation, polarization);
    this.scene_.draw(dt);
    this.placeTags_();
  }

  private syncReadouts_(): void {
    this.lastReadoutMs_ = performance.now();
    const reading = this.read_();
    this.scene_?.setRooms(reading.rooms?.() ?? {}, reading.clockMs);
    this.scene_?.setConditions(cctvConditions(this.site_, reading.clockMs, reading.events, reading.windMps), Math.min(1, reading.iceDb / HEAVY_ICE_DB));
    for (const button of this.paperButtons_) button.hidden = !missionItemBridge.available(button.dataset.item as MissionItem);
    const [brief] = this.paperButtons_;
    brief.classList.toggle('is-needed', missionItemBridge.locked());
    // The map of the computer may have appeared since
    if (this.seat_ === 'standing') this.cover_();
  }

  private syncSpot_(): void {
    this.leaveCable_();
    const spot = this.rooms_?.walk.spot;
    if (!spot) return;
    this.el.dataset.spot = spot.id;
    for (const button of this.spotButtons_) {
      if (button.dataset.spot === spot.id) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    }
    this.note_.textContent = this.seat_ === 'standing' ? spot.name : '';
  }

  /** The spots strip has the same places for the keyboard; the tags are for the pointer. */
  private placeTags_(): void {
    const walk = this.rooms_?.walk;
    if (!walk) return;
    const isShown = this.seat_ === 'standing' && !walk.isWalking;
    this.tagLayer_.hidden = !isShown;
    if (!isShown) return;
    if (this.tagsOf_ !== walk.spot.id) {
      this.tagsOf_ = walk.spot.id;
      this.tags_ = tagsFrom(walk.spot).map((tag) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.tabIndex = -1;
        button.className = tag.corners ? 'station-room-tag is-thing' : 'station-room-tag';
        button.innerHTML = `<span>${tag.text}</span>`;
        button.addEventListener('click', () => this.goTo(tag.to));
        return { tag, button };
      });
      this.tagLayer_.replaceChildren(...this.tags_.map(({ button }) => button));
    }
    this.eye_.aspect = this.el.clientWidth / Math.max(1, this.el.clientHeight);
    walk.apply(this.eye_);
    for (const { tag, button } of this.tags_) this.place_(tag, button);
  }

  private place_({ at, corners }: Tag, button: HTMLButtonElement): void {
    const points = (corners ?? [at]).map((p) => new Vector3(...p).project(this.eye_));
    button.hidden = points.some(({ x, y, z }) => z > 1 || Math.abs(x) > 0.97 || Math.abs(y) > 0.9);
    if (button.hidden) return;
    const xs = points.map(({ x }) => (x + 1) * 50);
    const ys = points.map(({ y }) => (1 - y) * 50);
    button.style.left = `${Math.min(...xs)}%`;
    button.style.top = `${Math.min(...ys)}%`;
    if (!corners) return;
    button.style.width = `${Math.max(...xs) - Math.min(...xs)}%`;
    button.style.height = `${Math.max(...ys) - Math.min(...ys)}%`;
  }
}
