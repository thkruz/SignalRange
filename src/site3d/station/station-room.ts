import clipboardJpg from '@app/assets/images/ui/field-kit/clipboard.jpg';
import documentsJpg from '@app/assets/images/ui/field-kit/documents.jpg';
import radioJpg from '@app/assets/images/ui/field-kit/radio.jpg';
import { cctvConditions } from '@app/cctv/cctv-conditions';
import type { CctvReading } from '@app/cctv/cctv-monitor';
import type { CctvSite } from '@app/cctv/cctv-sites';
import type { IndoorScene } from '@app/cctv/indoor/indoor-scene';
import { roomsSiteOf, useRoomsOf } from '@app/cctv/indoor/room-plan';
import { HOME, SEAT, SPOTS } from '@app/cctv/indoor/spots';
import { type Aim, Walk } from '@app/cctv/indoor/walk';
import { needHardware3d, PictureQuality } from '@app/cctv/picture-quality';
import type { CctvScene } from '@app/cctv/scene/cctv-scene';
import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { prefersReducedMotion } from '@app/game-menu/display-preferences';
import { acceptsSlowGraphics } from '@app/graphics/graphics-check';
import { type LoadWatch, watchLoad } from '@app/graphics/load-limit';
import { tellPictureLost } from '@app/graphics/lost-picture';
import { Logger } from '@app/logging/logger';
import { type MissionItem, missionItemBridge } from '@app/pages/mission-control/tabs/field-kit';
import { MinimalHud } from '@app/presentation/minimal-hud/minimal-hud';
import { PerspectiveCamera, Vector3 } from 'three';
import { computerTrouble } from '../faults/fault-state';
import type { Direction } from './focus-move';
import { placeTowards } from './heading';
import { isAtRack1, placesFrom } from './places';
import { ROOM_CONTROLS, type RoomControlId, type RoomControls } from './room-controls';
import { REACH, RoomDot } from './room-dot';
import { OVER_THE_ROOM, RoomInput } from './room-input';
import { RoomLog } from './room-log';
import { type CursorNeed, RoomLook } from './room-look';
import { nextSeat, type Seat, type SeatEvent } from './seat';
import './room-windows.css';
import './station-room.css';
import { CLOSE_SPOTS, type Tag, tagsFrom } from './tags';
import { unitReadout } from './unit-readout';

const READOUT_MS = 250;
const LOOK_ACROSS = 1.6;
const HEAVY_ICE_DB = 3;
/** A press that moves further than this looks around; a shorter one is a click */
const CLICK_PX = 6;
/** A cable is put down when the player looks this far away from it, radians */
const LOOK_AWAY = 0.2;
const FADE_MS = 250;
const LOAD_LIMIT_MS = 60_000;
const WORKSTATION = SPOTS.find(({ id }) => id === SEAT)?.part;
/** Before this a second press of the button is a double click. After it, the button is the way back. */
const CANCEL_AFTER_MS = 1000;
/** Everything the room hides. Hidden things must not take the keyboard. */
const COMPUTER = '#mission-command-bar-mount, .app-shell-main, #timeline-deck-container, header.header, footer.footer, #kt-embed-host';

/** The arrow keys, and W A S D for the hand that is not on the mouse */
const WAYS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
};
const WAY_SIGNS: Readonly<Record<Direction, string>> = { up: '↑', down: '↓', left: '←', right: '→' };

const PAPERS: readonly { item: MissionItem; name: string; key: string; picture: string }[] = [
  { item: 'brief', name: 'Mission brief', key: 'B', picture: documentsJpg },
  { item: 'checklist', name: 'Checklist', key: 'C', picture: clipboardJpg },
  { item: 'dialog-history', name: 'Messages', key: 'M', picture: radioJpg },
];

export interface StationRoomOptions {
  onPause?: () => void;
  /** The working buttons of the units */
  controls?: RoomControls;
  /** The mission cannot be finished without the rooms: without a picture they are still there, in words and buttons */
  isNeeded?: boolean;
  /** The station whose rooms these are */
  stationId?: string;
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
  private readonly allButton_: HTMLButtonElement;
  private readonly unitList_: HTMLElement;
  private readonly clock_: HTMLElement;
  private readonly paperButtons_: HTMLButtonElement[];
  private readonly note_: HTMLElement;
  private readonly cableName_: HTMLElement;
  private readonly cablePick_: HTMLSelectElement;
  private cables_: ReturnType<IndoorScene['cableList']> = [];
  private readonly controlButtons_: HTMLButtonElement[];
  private readonly readout_: HTMLElement;
  private readonly backButton_: HTMLButtonElement;
  private readonly said_: HTMLElement;
  private readonly controls_: RoomControls | undefined;
  private readonly isNeeded_: boolean;
  private readonly stationId_: string;
  /** Where the player is when there is no picture */
  private flatWalk_: Walk | null = null;
  private readonly hud_: MinimalHud;
  private readonly input_: RoomInput;
  private readonly look_: RoomLook;
  private readonly dot_ = new RoomDot();
  /** The player has turned the view, so it is theirs: walking does not turn it. With keys alone the walk has to. */
  private isOwnView_ = false;
  /** Where the player looked before going close to a unit */
  private viewBefore_: (Aim & { readonly spot: string }) | null = null;
  /** The cable whose name is up, and how far the player has turned since */
  private cableRead_: { readonly id: string | undefined; turned: number } | null = null;
  private readonly quality_ = new PictureQuality();
  private readonly eye_ = new PerspectiveCamera();
  private readonly covered_ = new Set<HTMLElement>();
  private seat_: Seat = 'seated';
  /** Something else holds the keyboard: the room is drawn, but the player has not got up yet as far as anybody can tell */
  private isHeld_ = false;
  private scene_: CctvScene | null = null;
  private rooms_: IndoorScene | null = null;
  /** Loading under way or done. A player who gives up and tries again waits for the same one. */
  private loading_: Promise<void> | null = null;
  private watch_: LoadWatch | null = null;
  private ready_: Promise<void> | undefined;
  private cancelTimer_ = 0;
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
  /** Which call of standUp is the newest: an older load that ends late changes nothing */
  private attempt_ = 0;
  private focusBefore_: HTMLElement | null = null;
  /** The player has been asked up because the computer is out. Once: without a picture of the room they stay at the computer. */
  private isAskedUp_ = false;
  /** Why there is no room to stand up in */
  private notice_: HTMLElement | null = null;

  constructor(
    host: HTMLElement,
    private readonly site_: CctvSite,
    private readonly read_: () => CctvReading,
    { onPause, controls, isNeeded = false, stationId = 'Station' }: StationRoomOptions = {}
  ) {
    const rooms = roomsSiteOf(site_);
    if (rooms) useRoomsOf(rooms);
    this.controls_ = controls;
    this.isNeeded_ = isNeeded;
    this.stationId_ = stationId;
    this.el = document.createElement('section');
    this.el.className = 'station-room';
    this.el.tabIndex = -1;
    this.el.setAttribute('aria-label', 'Operations rooms');
    this.el.innerHTML = html`
      <div class="station-room-tags" aria-hidden="true"></div>
      <div class="station-room-dock">
        <div class="station-room-papers">
          ${PAPERS.map(({ item, name, key, picture }) => `<button type="button" class="station-room-paper" data-item="${item}" aria-keyshortcuts="${key}"><img src="${picture}" alt="" draggable="false" /><span>${name}</span></button>`).join('')}
        </div>
        <div class="station-room-rows">
          <div class="station-room-bar">
            <p class="station-room-clock">Mission time <time></time></p>
            <button type="button" class="station-room-spot station-room-all" aria-expanded="false">All places</button>
            <nav class="station-room-spots" aria-label="Places to go">
              ${SPOTS.filter(({ id }) => !CLOSE_SPOTS.includes(id))
                .map(({ id, name }) => `<button type="button" class="station-room-spot" data-spot="${id}">${id === SEAT ? 'Sit down at the computer' : name}</button>`)
                .join('')}
            </nav>
          </div>
          <div class="station-room-acts" role="group" aria-label="Units of ${stationId}">
            <nav class="station-room-close" aria-label="${stationId}: read a unit" hidden>
              ${SPOTS.filter(({ id }) => CLOSE_SPOTS.includes(id))
                .map(({ id, name }) => `<button type="button" class="station-room-spot" data-spot="${id}">${name}</button>`)
                .join('')}
            </nav>
            <div class="station-room-controls">
              ${ROOM_CONTROLS.map(({ id, label }) => `<button type="button" class="station-room-spot" data-control="${id}" hidden>${label}</button>`).join('')}
            </div>
            <button type="button" class="station-room-spot station-room-back" hidden>Step back</button>
            <label class="station-room-cables" hidden><span>Read a cable</span><select></select></label>
            <div class="station-room-readout"></div>
          </div>
        </div>
        <div class="station-room-line">
          <p class="station-room-said" role="status"></p>
          <p class="station-room-hints" aria-hidden="true"></p>
        </div>
      </div>
      <p class="station-room-cable" hidden></p>
      <p class="station-room-note" role="status"></p>
    `;
    this.el.prepend(this.canvas_);
    this.tagLayer_ = qs('.station-room-tags', this.el);
    this.tagLayer_.after(this.dot_.el);
    this.note_ = qs('.station-room-note', this.el);
    this.unitList_ = qs('.station-room-close', this.el);
    this.clock_ = qs('.station-room-clock time', this.el);
    this.allButton_ = qs('.station-room-all', this.el) as HTMLButtonElement;
    this.allButton_.addEventListener('click', () => this.listPlaces_(!this.isListing_));
    this.cableName_ = qs('.station-room-cable', this.el);
    this.cablePick_ = qs('.station-room-cables select', this.el);
    this.cablePick_.addEventListener('change', () => this.readCable_(this.cablePick_.value));
    this.spotButtons_ = [...this.el.querySelectorAll<HTMLButtonElement>('[data-spot]')];
    this.paperButtons_ = [...this.el.querySelectorAll<HTMLButtonElement>('[data-item]')];
    this.controlButtons_ = [...this.el.querySelectorAll<HTMLButtonElement>('[data-control]')];
    this.readout_ = qs('.station-room-readout', this.el);
    this.said_ = qs('.station-room-said', this.el);
    this.backButton_ = qs('.station-room-back', this.el) as HTMLButtonElement;
    this.backButton_.addEventListener('click', () => {
      this.goTo('racks');
      this.el.focus({ preventScroll: true });
    });
    for (const button of this.controlButtons_) button.addEventListener('click', () => this.press(button.dataset.control as RoomControlId));
    for (const button of this.spotButtons_) button.addEventListener('click', () => this.goTo(button.dataset.spot ?? HOME, true));
    for (const button of this.paperButtons_) {
      button.addEventListener('click', () => {
        missionItemBridge.open(button.dataset.item as MissionItem);
        this.input_.expectPanel(button.dataset.item ?? '');
      });
    }
    this.hud_ = new MinimalHud(this.el, { onPause, scene: 'room' });
    this.standButton = document.createElement('button');
    this.standButton.type = 'button';
    this.standButton.className = 'stand-up-button';
    this.standButton.textContent = 'Stand up';
    this.standButton.addEventListener('click', () => (this.seat_ === 'opening' ? this.stay_() : void this.standUp()));
    this.watchCanvas_();
    this.input_ = new RoomInput({
      el: this.el,
      hintLine: qs('.station-room-hints', this.el),
      cablePick: this.cablePick_,
      standButton: this.standButton,
      spot: () => this.walk_?.spot,
      isStanding: () => this.seat_ === 'standing' && !this.isHeld_,
      back: () => this.stepBack_(),
      step: (by) => this.step_(by),
      look: (yaw, pitch) => this.turnHead_(yaw, pitch),
      sit: () => this.goTo(SEAT),
      pause: onPause,
      mouseLook: () => this.look_.state,
    });
    this.look_ = new RoomLook({
      el: this.el,
      isReady: () => this.seat_ === 'standing' && !this.isHeld_ && !!this.rooms_,
      need: () => this.cursorNeed_,
      device: () => this.input_.device,
      pitch: () => this.rooms_?.walk.pitch ?? 0,
      turn: (yaw, pitch) => this.turnHead_(yaw, pitch),
      act: () => this.useAimed_(),
      changed: (isOn) => this.showLook_(isOn),
    });
    document.addEventListener('keydown', this.onKey_);
    EventBus.getInstance().on(Events.UPDATE, this.leaveDeadComputer_);
    host.append(this.el);
    this.show_();
  }

  get seat(): Seat {
    return this.seat_;
  }

  /** Why nobody can work at the computer, or undefined when they can */
  get trouble(): string | undefined {
    return computerTrouble(this.stationId_, WORKSTATION);
  }

  /** Nobody can work at a computer that goes dark, so the player gets up and reads why */
  private readonly leaveDeadComputer_ = (): void => {
    if (!this.trouble) this.isAskedUp_ = false;
    else if (this.seat_ === 'seated' && !this.isAskedUp_) void this.standUp();
  };

  /** Until `release`, the room shows as `arriving` and takes no input */
  hold(): void {
    this.isHeld_ = true;
    this.show_();
  }

  release(): void {
    if (!this.isHeld_) return;
    this.isHeld_ = false;
    if (this.isDisposed_) return;
    this.show_();
    if (this.seat_ !== 'standing') return;
    this.el.focus({ preventScroll: true });
    this.syncSpot_();
  }

  /** Get up and look at the room. False, and the player stays at the computer, when the room has no picture. */
  async standUp(isArriving = false): Promise<boolean> {
    if (this.seat_ !== 'seated' || this.isDisposed_) return false;
    this.focusBefore_ = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.standUpMs_ = performance.now();
    this.isAskedUp_ = !!this.trouble;
    this.notice_?.remove();
    const isFirst = !this.scene_;
    const attempt = ++this.attempt_;
    // Disposed, given up, or the graphics were lost, while loading
    const isOver = (): boolean => this.isDisposed_ || attempt !== this.attempt_ || this.seat !== 'opening';
    this.move_('stand-up');
    try {
      await this.inTime_(this.loadOnce_());
      if (isOver()) return false;
      this.el.classList.toggle('is-flat', !this.rooms_);
      this.walk_?.go(isArriving ? HOME : SEAT, true);
      this.syncReadouts_();
      this.fit_();
      this.ready_ ??= this.scene_?.getReady();
      await this.inTime_(this.ready_);
    } catch (error) {
      if (isOver()) return false;
      const reason = error instanceof Error ? error.message : String(error);
      Logger.warn(`The operations room has no picture: ${reason}`);
      this.unload_();
      this.tellWhy_(reason);
      if (!this.isNeeded_) {
        this.standButton.title = 'The room cannot be shown on this computer';
        this.move_('failed');
        return false;
      }
      this.flatWalk_ = new Walk();
    }
    if (isOver()) return false;
    this.el.classList.toggle('is-flat', !this.rooms_);
    this.walk_?.go(isArriving ? HOME : SEAT, true);
    this.listCables_();
    this.syncReadouts_();
    this.fit_();
    this.lastDrawMs_ = performance.now();
    this.draw_(0);
    this.move_('ready');
    // In front of a dead computer they stay, and the line there says what is wrong
    if (!isArriving && !this.trouble) this.walk_?.go(HOME, this.isStill_);
    this.syncSpot_();
    this.el.focus({ preventScroll: true });
    performance.measure(isFirst ? 'station-room:first' : 'station-room:return', { start: this.standUpMs_, end: performance.now() });
    this.frame_ = requestAnimationFrame(this.tick_);

    return true;
  }

  /** The player does not want to wait. The rooms go on loading for the next time. */
  private stay_(): void {
    if (this.seat_ !== 'opening') return;
    this.attempt_++;
    this.move_('sit-down');
    this.standButton.focus({ preventScroll: true });
  }

  async sitDown(): Promise<void> {
    if (this.seat_ !== 'standing') return;
    const { trouble } = this;
    if (trouble) {
      // They see the dark screens for themselves
      if (this.walk_?.spot.id !== SEAT) this.walkTo_(SEAT);
      this.said_.textContent = trouble;
      return;
    }
    this.move_('sit-down');
    const walk = this.walk_;
    const isStill = this.isStill_;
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

  /** `isNamed`: picked from the list of places, so the player wants to see it, wherever they look now */
  goTo(spot: string, isNamed = false): void {
    if (this.seat_ !== 'standing') return;
    if (spot === SEAT) {
      void this.sitDown();
      return;
    }
    this.look_.want();
    this.walkTo_(spot, isNamed);
  }

  /** Close to a unit and back again, the player looks where they looked before. Elsewhere they keep a view of their own. */
  private walkTo_(spot: string, isNamed = false): void {
    const walk = this.walk_;
    if (!walk) return;
    const isClose = CLOSE_SPOTS.includes(spot);
    if (isClose && !CLOSE_SPOTS.includes(walk.spot.id)) this.viewBefore_ = walk.isWalking ? null : { spot: walk.spot.id, yaw: walk.yaw, pitch: walk.pitch };
    const before = this.viewBefore_?.spot === spot && CLOSE_SPOTS.includes(walk.spot.id) ? this.viewBefore_ : undefined;
    const isKept = this.isOwnView_ && !isNamed && !isClose && !CLOSE_SPOTS.includes(walk.spot.id);
    if (!isClose) this.viewBefore_ = null;
    if (!isKept) this.look_.settle();
    walk.go(spot, this.isStill_, isKept ? 'keep' : before);
    this.syncSpot_();
  }

  /** What the player needs a cursor for */
  private get cursorNeed_(): CursorNeed | null {
    const { question } = this.input_;
    if (document.querySelector(OVER_THE_ROOM)) return { key: 'window', isHard: true };
    if (CLOSE_SPOTS.includes(this.walk_?.spot.id ?? '')) return { key: 'unit', isHard: true };
    if (question.isOpen) return { key: 'question', isHard: !question.canFold };
    if (this.input_.hasPanel) return { key: 'paper', isHard: false };
    if (this.isListing_) return { key: 'places', isHard: false };

    return document.activeElement === this.cablePick_ ? { key: 'cables', isHard: false } : null;
  }

  private turnHead_(yaw: number, pitch: number): void {
    this.isOwnView_ = true;
    this.rooms_?.walk.look(yaw, pitch);
    if (!this.cableRead_) return;
    this.cableRead_.turned += Math.abs(yaw) + Math.abs(pitch);
    if (this.cableRead_.turned > LOOK_AWAY) this.leaveCable_();
  }

  private showLook_(isOn: boolean): void {
    this.el.classList.toggle('is-looking', isOn);
    if (isOn && this.el.contains(document.activeElement)) this.el.focus({ preventScroll: true });
    if (this.seat_ === 'standing') this.input_.sync();
  }

  /** A click with the dot */
  private useAimed_(): void {
    const { aimed } = this.dot_;
    if (this.seat_ !== 'standing' || this.walk_?.isWalking) return;
    if (aimed && 'tag' in aimed) {
      if (aimed.tag.control) this.press(aimed.tag.control);
      else this.goTo(aimed.tag.to);
      return;
    }
    const cable = this.cables_.find(({ id }) => id === aimed?.cable);
    if (cable) this.tellCableAt_(cable, this.canvas_.clientWidth / 2, this.canvas_.clientHeight / 2);
    else this.leaveCable_();
  }

  /** A button of a unit, pressed in the picture or beside it */
  press(id: RoomControlId): void {
    if (this.seat_ !== 'standing' || !this.controls_) return;
    this.said_.textContent = this.controls_.press(id);
    this.syncReadouts_();
  }

  dispose(): void {
    if (this.isDisposed_) return;
    this.isDisposed_ = true;
    clearTimeout(this.cancelTimer_);
    RoomLog.leave();
    cancelAnimationFrame(this.frame_);
    document.removeEventListener('keydown', this.onKey_);
    EventBus.getInstance().off(Events.UPDATE, this.leaveDeadComputer_);
    this.uncover_();
    this.hud_.dispose();
    this.look_.dispose();
    this.input_.dispose();
    this.unload_();
    this.notice_?.remove();
    this.standButton.remove();
    this.el.remove();
    document.body.classList.remove('in-rooms', 'is-room-close');
    delete document.body.dataset.roomSeat;
  }

  /** A sheet over the computer, or over the room in words, until the player puts it away */
  private tellWhy_(reason: string): void {
    const notice = document.createElement('section');
    notice.className = 'station-room-notice';
    notice.setAttribute('role', 'alert');
    notice.innerHTML = html`
      <h2>The rooms of ${this.stationId_} cannot be shown</h2>
      <p>${this.isNeeded_ ? 'You can still go from place to place with the buttons.' : 'The mission goes on at the computer. Stand up to try again.'}</p>
      <p class="station-room-reason"></p>
      <button type="button">OK</button>
    `;
    qs('.station-room-reason', notice).textContent = reason;
    qs('button', notice).addEventListener('click', () => notice.remove());
    this.notice_ = notice;
    (this.isNeeded_ ? this.el : (this.el.parentElement ?? document.body)).append(notice);
  }

  private get walk_(): Walk | undefined {
    return this.rooms_?.walk ?? this.flatWalk_ ?? undefined;
  }

  /** Without a picture there is nothing to watch on the way */
  private get isStill_(): boolean {
    return !this.rooms_ || prefersReducedMotion();
  }

  private move_(event: SeatEvent): void {
    this.seat_ = nextSeat(this.seat_, event);
    this.show_();
    this.logPlace_();
  }

  /** The objectives learn at which unit the player stands, once they have got there */
  private logPlace_(): void {
    const walk = this.walk_;
    const part = this.seat_ === 'standing' && !walk?.isWalking ? walk?.spot.part : undefined;
    if (part) RoomLog.arrive(part);
    else RoomLog.leave();
  }

  /** room-windows.css reads these on the body; a :has() rule there would cost a page style on every text change */
  private markPage_(): void {
    const { classList, dataset } = document.body;
    classList.add('in-rooms');
    classList.toggle('is-room-close', this.el.classList.contains('is-close'));
    dataset.roomSeat = this.el.dataset.seat;
  }

  private show_(): void {
    const isUp = this.seat_ === 'standing' || this.seat_ === 'sitting';
    this.el.dataset.seat = this.isHeld_ && this.seat_ === 'standing' ? 'arriving' : this.seat_;
    this.el.inert = !isUp || this.isHeld_;
    this.markPage_();
    this.hud_.setActive(isUp && !this.isHeld_);
    this.look_.sync();
    this.showStandButton_();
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

  private showStandButton_(): void {
    clearTimeout(this.cancelTimer_);
    const isOpening = this.seat_ === 'opening';
    this.standButton.disabled = this.seat_ !== 'seated';
    this.standButton.textContent = isOpening ? 'Standing up' : 'Stand up';
    // No way back to a computer that a fault has taken out
    if (!isOpening || this.trouble) return;
    this.cancelTimer_ = window.setTimeout(() => {
      this.standButton.disabled = false;
      this.standButton.textContent = 'Cancel standing up';
    }, CANCEL_AFTER_MS);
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

  private loadOnce_(): Promise<void> {
    if (this.loading_) return this.loading_;
    const loading = this.load_();
    this.loading_ = loading;
    loading.catch(() => {
      // Failed after the player gave up: nobody else clears it away for the next try
      if (this.loading_ === loading && this.seat_ === 'seated' && !this.isDisposed_) this.unload_();
    });

    return loading;
  }

  private async load_(): Promise<void> {
    if (this.scene_ && this.rooms_) return;
    this.flatWalk_ = null;
    const canvas = this.canvas_;
    if (!acceptsSlowGraphics()) needHardware3d();
    const { CctvScene: Scene } = await import('@app/cctv/scene/cctv-scene');
    const scene = await Scene.create(canvas, this.site_, acceptsSlowGraphics());
    if (this.isDisposed_ || canvas !== this.canvas_) {
      scene.dispose();
      return;
    }
    this.watch_?.step('rooms');
    this.scene_ = scene;
    // For timing the steps of the picture on a test device, loading included
    if (__DEV_HOOKS__) Object.assign(window, { __stationRoom: this });
    scene.setContactShading(this.quality_.hasContactShading);
    const rooms = await scene.enter();
    if (this.scene_ === scene) this.rooms_ = rooms;
  }

  /** What comes too late finds another canvas and is thrown away */
  private async inTime_(step: Promise<void> | undefined): Promise<void> {
    this.watch_?.stop();
    let watch: LoadWatch | null = null;
    const limit = new Promise<never>((_, reject) => {
      watch = watchLoad(LOAD_LIMIT_MS, () => reject(new Error('loading took too long')));
      this.watch_ = watch;
    });
    await Promise.race([step, limit]).finally(() => watch?.stop());
  }

  /** Free everything. A canvas whose graphics are gone never draws again, so the next visit gets a new one. */
  private unload_(): void {
    this.loading_ = null;
    this.ready_ = undefined;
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
    let hand = { id: -1, x: 0, y: 0 };
    canvas.addEventListener('pointerdown', ({ pointerId, isPrimary, clientX, clientY }) => {
      // A second finger does not turn the head
      if (!isPrimary) return;
      dragged = 0;
      hand = { id: pointerId, x: clientX, y: clientY };
    });
    canvas.addEventListener('click', ({ offsetX, offsetY }) => {
      if (dragged < CLICK_PX) this.nameCable_(offsetX, offsetY);
      if (this.look_.canLook) this.look_.press();
    });
    canvas.addEventListener('pointermove', ({ buttons, pointerId, clientX, clientY }) => {
      if (this.look_.canLook) return;
      if (!(buttons & 1) || pointerId !== hand.id || this.seat_ !== 'standing') return;
      const [across, down] = [clientX - hand.x, clientY - hand.y];
      hand = { id: pointerId, x: clientX, y: clientY };
      dragged += Math.abs(across) + Math.abs(down);
      if (dragged >= CLICK_PX) this.leaveCable_();
      const turn = LOOK_ACROSS / Math.max(1, canvas.clientWidth);
      this.turnHead_(across * turn, down * turn);
    });
    canvas.addEventListener('webglcontextlost', () => {
      if (this.isDisposed_ || canvas !== this.canvas_) return;
      Logger.warn('The operations room lost its picture; the player is back at the computer.');
      this.unload_();
      this.move_('lost');
      tellPictureLost({ goOn: 'Go on at the computer', restore: { label: 'Show the room again', run: () => void this.standUp() } });
    });
  }

  /** A cable that is clicked lights up, with its name and both its ends beside it */
  private nameCable_(x: number, y: number): void {
    const rooms = this.rooms_;
    if (!rooms || this.seat_ !== 'standing' || rooms.walk.isWalking) return;
    const { clientWidth, clientHeight } = this.canvas_;
    // A thin cable is only a few pixels wide, so a click just beside it counts as well
    let cable: ReturnType<typeof rooms.chooseCable>;
    for (const [dx, dy] of REACH) {
      cable = rooms.chooseCable(((x + dx) / Math.max(1, clientWidth)) * 2 - 1, 1 - ((y + dy) / Math.max(1, clientHeight)) * 2);
      if (cable) break;
    }
    if (!cable) {
      this.leaveCable_();
      return;
    }
    this.tellCableAt_(cable, x, y);
  }

  private tellCableAt_(cable: { name: string; from: string; to: string }, x: number, y: number): void {
    const { clientWidth, clientHeight } = this.canvas_;
    this.cablePick_.value = '';
    this.tellCable_(cable);
    this.cableName_.classList.remove('is-listed');
    this.cableName_.classList.toggle('is-left', x > clientWidth * 0.7);
    Object.assign(this.cableName_.style, { left: `${x}px`, top: `${Math.min(Math.max(y, 60), clientHeight - 60)}px` });
  }

  private tellCable_({ name, from, to }: { name: string; from: string; to: string }): void {
    this.cableRead_ = { id: this.cables_.find((c) => c.name === name && c.from === from && c.to === to)?.id, turned: 0 };
    this.dot_.forget();
    const line = (tag: string, text: string): HTMLElement => Object.assign(document.createElement(tag), { textContent: text });
    this.cableName_.replaceChildren(line('strong', name), line('span', from), line('span', to));
    this.cableName_.hidden = false;
    this.note_.textContent = `${name} from ${from} to ${to}`;
  }

  private listCables_(): void {
    this.cables_ = this.rooms_?.cableList?.() ?? [];
    const options = this.cables_.map(({ id, name, from, to }) => new Option(`${name}: ${from} to ${to}`, id));
    options.sort((a, b) => a.text.localeCompare(b.text, 'en-US', { numeric: true }));
    this.cablePick_.replaceChildren(new Option('None', ''), ...options);
    (this.cablePick_.parentElement as HTMLElement).hidden = this.cables_.length === 0;
  }

  /** The same words as a click gives, beside the list instead of at the pointer */
  private readCable_(id: string): void {
    const cable = this.cables_.find((c) => c.id === id);
    if (!cable) {
      this.leaveCable_();
      return;
    }
    this.rooms_?.showCable(id);
    this.tellCable_(cable);
    this.cableName_.classList.remove('is-left');
    this.cableName_.classList.add('is-listed');
    this.cableName_.removeAttribute('style');
  }

  private leaveCable_(): void {
    if (this.cableName_.hidden) return;
    this.cablePick_.value = '';
    this.cableName_.hidden = true;
    this.cableRead_ = null;
    this.dot_.forget();
    this.rooms_?.leaveCable();
  }

  private get isListing_(): boolean {
    return this.allButton_.getAttribute('aria-expanded') === 'true';
  }

  /** The bar holds the next places; opened, it holds all of them */
  private listPlaces_(isOpen: boolean): void {
    this.allButton_.setAttribute('aria-expanded', String(isOpen));
    this.el.classList.toggle('is-listing', isOpen);
    const near = placesFrom(this.walk_?.spot.id ?? HOME);
    for (const button of this.spotButtons_) if (!this.unitList_.contains(button)) button.hidden = !isOpen && !near.has(button.dataset.spot ?? '');
  }

  /** A narrow window scrolls the bar: the place the player is at stays in it. Only the bar moves, never the room. */
  private showCurrent_(): void {
    const button = this.el.querySelector<HTMLElement>('.station-room-bar [aria-current]');
    const bar = button?.closest<HTMLElement>('.station-room-bar');
    if (!button || !bar || button.hidden) return;
    const [at, box] = [button.getBoundingClientRect(), bar.getBoundingClientRect()];
    bar.scrollLeft += Math.min(0, at.left - box.left) + Math.max(0, at.right - box.right);
  }

  private readonly onKey_ = (event: KeyboardEvent): void => {
    if (this.seat_ !== 'standing' || this.isHeld_ || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    const { target } = event;
    const isElsewhere = target instanceof Element && target !== document.body && !this.el.contains(target);
    if (isElsewhere || document.querySelector(OVER_THE_ROOM)) return;
    if (event.key === 'Escape') {
      // An open paper closes first, by itself; at the operations room Escape opens the game menu
      if (this.input_.hasPanel) return;
      if (this.stepBack_()) event.preventDefault();
      return;
    }
    // The list of cables has its own arrow keys
    const direction = WAYS[event.key] ?? WAYS[event.key.toLowerCase()];
    if (target === this.cablePick_ || !direction) return;
    // A key that is held goes one place, not through the whole station
    if (!event.repeat) this.goTowards_(direction);
    event.preventDefault();
  };

  /** The place that lies that way from where the player looks; on the way to a place, from there */
  private towards_(direction: Direction): string | undefined {
    const walk = this.walk_;
    // Ahead is what the dot is on: it says so itself, and the nearest place by angle may be another one
    const { aimed } = this.dot_;
    if (direction === 'up' && aimed && 'tag' in aimed && !aimed.tag.control) return aimed.tag.to;

    return walk && placeTowards(SPOTS, walk.spot, walk.aim, direction)?.id;
  }

  private goTowards_(direction: Direction): void {
    const spot = this.towards_(direction);
    if (spot === undefined) return;
    this.look_.want();
    // Only as far as the chair: sitting down is a choice of its own
    this.walkTo_(spot);
  }

  /** The buttons of the places say which arrow goes there now */
  private signWays_(): void {
    const ways = new Map<string | undefined, string>();
    if (this.look_.isOn || this.input_.device === 'keys') {
      for (const [direction, sign] of Object.entries(WAY_SIGNS)) {
        const spot = this.towards_(direction as Direction);
        ways.set(spot, `${ways.get(spot) ?? ''}${sign}`);
      }
    }
    for (const { dataset } of this.spotButtons_) {
      const way = ways.get(dataset.spot);
      if (dataset.way === way) continue;
      if (way) dataset.way = way;
      else delete dataset.way;
    }
  }

  private step_(by: 1 | -1): void {
    this.look_.want();
    this.look_.settle();
    this.viewBefore_ = null;
    this.walk_?.step(by, this.isStill_);
    this.syncSpot_();
  }

  /** Put down the last thing that was taken up: the list, a cable, a unit, the place. False when nothing is left. */
  private stepBack_(): boolean {
    const spot = this.walk_?.spot.id ?? HOME;
    if (this.isListing_) {
      this.listPlaces_(false);
      this.allButton_.focus({ preventScroll: true });
    } else if (!this.cableName_.hidden) this.leaveCable_();
    else if (spot === HOME) return false;
    else this.walkTo_(CLOSE_SPOTS.includes(spot) ? 'racks' : HOME);

    return true;
  }

  private readonly tick_ = (now: number): void => {
    this.frame_ = requestAnimationFrame(this.tick_);
    const hold = now - this.lastFrameMs_;
    this.lastFrameMs_ = now;
    const card = this.scene_?.card.read(now);
    if (!this.didJustDraw_) this.quality_.rest(hold);
    else if (this.quality_.watch(hold, card)) this.scene_?.setContactShading(this.quality_.hasContactShading);
    this.didJustDraw_ = false;
    if (now - this.lastReadoutMs_ >= READOUT_MS) this.syncReadouts_();
    const wait = 1000 / this.quality_.fps;
    if (now - this.lastDrawMs_ < wait - 4) return;
    const dt = Math.min(Math.max(0, now - this.lastDrawMs_) / 1000, 0.2);
    this.lastDrawMs_ = now;
    this.didJustDraw_ = true;
    this.draw_(dt);
    this.scene_?.card.drawn(now);
  };

  private fit_(): void {
    const { width, height } = this.quality_.fit(this.canvas_.clientWidth, this.canvas_.clientHeight);
    if (width !== this.size_.width || height !== this.size_.height) {
      this.size_ = { width, height };
      this.scene_?.resize(width, height);
    }
  }

  private draw_(dt: number): void {
    if (!this.scene_) return;
    this.look_.tick(dt * 1000);
    this.el.classList.toggle('is-asking', this.look_.state === 'off');
    this.logPlace_();
    this.fit_();
    const { azimuth, elevation, polarization } = this.read_();
    this.scene_.setPose(azimuth, elevation, polarization);
    this.scene_.draw(dt);
    this.placeTags_();
    this.signWays_();
  }

  private syncReadouts_(): void {
    this.lastReadoutMs_ = performance.now();
    const reading = this.read_();
    this.scene_?.setRooms(reading.rooms?.() ?? {}, reading.clockMs);
    this.syncClock_(reading.clockMs);
    this.scene_?.setConditions(cctvConditions(this.site_, reading.clockMs, reading.events, reading.windMps), Math.min(1, reading.iceDb / HEAVY_ICE_DB));
    for (const button of this.paperButtons_) button.hidden = !missionItemBridge.available(button.dataset.item as MissionItem);
    const [brief] = this.paperButtons_;
    brief.classList.toggle('is-needed', missionItemBridge.locked());
    // The map of the computer may have appeared since
    if (this.seat_ === 'standing') this.cover_();
    this.syncUnit_(reading);
    this.input_.sync();
  }

  /** The command bar's own clock, which the room hides; its source when there is no command bar */
  private syncClock_(clockMs: number): void {
    const bar = document.querySelector('#utc-clock')?.textContent ?? '';
    const time = /\d/u.test(bar) ? bar : `${new Date(clockMs).toISOString().slice(11, 19)} UTC`;
    if (this.clock_.textContent !== time) this.clock_.textContent = time;
  }

  /** The buttons of the unit in front of the player, and what its front says */
  private syncUnit_(reading = this.read_()): void {
    const spot = this.walk_?.spot;
    for (const button of this.controlButtons_) {
      const id = button.dataset.control as RoomControlId;
      button.hidden = !this.controls_ || ROOM_CONTROLS.find((c) => c.id === id)?.spot !== spot?.id;
      if (!button.hidden) button.setAttribute('aria-pressed', String(this.controls_?.isOn(id)));
    }
    const isClose = !!spot && CLOSE_SPOTS.includes(spot.id);
    this.backButton_.hidden = !isClose;
    this.el.classList.toggle('is-close', isClose);
    if (!this.isDisposed_) this.markPage_();
    const part = spot?.part;
    const lines = part ? unitReadout(part, reading.rooms?.()[part], reading.clockMs) : [];
    const words = [...lines, (part && this.rooms_?.lampsOf?.(part)) || ''].filter(Boolean).join('\n');
    if (this.readout_.textContent !== words) this.readout_.textContent = words;
  }

  private syncSpot_(): void {
    this.leaveCable_();
    this.logPlace_();
    const spot = this.walk_?.spot;
    if (!spot) return;
    if (this.el.dataset.spot !== spot.id) this.said_.textContent = '';
    this.el.dataset.spot = spot.id;
    this.unitList_.hidden = !isAtRack1(spot.id);
    this.listPlaces_(false);
    for (const button of this.spotButtons_) {
      if (button.dataset.spot === spot.id) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    }
    this.showCurrent_();
    this.note_.textContent = this.seat_ === 'standing' ? spot.name : '';
    this.offerSeat_(spot.id);
    this.syncUnit_();
    this.input_.sync();
  }

  /** The computer stays dead until the player sits, so the way on is put under their hand and in words */
  private offerSeat_(spot: string): void {
    const sit = this.spotButtons_.find((b) => b.dataset.spot === SEAT);
    if (this.seat_ !== 'standing') return;
    if (spot === SEAT) {
      this.said_.textContent =
        this.trouble ??
        (this.input_.device === 'pad' ? 'At the workstation. Press A to sit down, or B to go back.' : 'At the workstation. Press Enter to sit down, or Escape to go back.');
      sit?.focus({ preventScroll: true });
    } else if (sit && document.activeElement === sit) this.el.focus({ preventScroll: true });
  }

  /** The spots strip has the same places for the keyboard; the tags are for the pointer. */
  private placeTags_(): void {
    const walk = this.rooms_?.walk;
    if (!walk) return;
    const isShown = this.seat_ === 'standing' && !walk.isWalking;
    this.tagLayer_.hidden = !isShown;
    if (!isShown) {
      this.dot_.clear({ tags: this.tags_, read: undefined, showCable: this.showCables_ });
      return;
    }
    if (this.tagsOf_ !== walk.spot.id) {
      this.tagsOf_ = walk.spot.id;
      this.tags_ = tagsFrom(walk.spot).map((tag) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.tabIndex = -1;
        button.className = `station-room-tag${tag.corners ? ' is-thing' : ''}${tag.isQuiet ? ' is-quiet' : ''}`;
        button.innerHTML = `<span>${tag.text}</span>`;
        const { control } = tag;
        button.addEventListener('click', () => (control ? this.press(control) : this.goTo(tag.to)));
        return { tag, button };
      });
      this.tagLayer_.replaceChildren(...this.tags_.map(({ button }) => button));
    }
    this.eye_.aspect = this.canvas_.clientWidth / Math.max(1, this.canvas_.clientHeight);
    walk.apply(this.eye_);
    // A finger and a gamepad do not hover: the button in the dock names the thing in the picture
    const inHand = document.activeElement instanceof HTMLElement ? document.activeElement.dataset : {};
    for (const { tag, button } of this.tags_) {
      this.place_(tag, button);
      button.classList.toggle('is-pointed', !!tag.isQuiet && (tag.control ? tag.control === inHand.control : tag.to === inHand.spot));
    }
    this.pointDot_();
  }

  private readonly showCables_ = (...ids: string[]): void => this.rooms_?.showCable?.(...ids);

  private pointDot_(): void {
    const rooms = this.rooms_;
    if (!rooms) return;
    const shared = { tags: this.tags_, read: this.cableRead_?.id, showCable: this.showCables_ };
    if (!this.look_.isOn) {
      this.dot_.clear(shared, this.focusedLamps_());
      return;
    }
    const { clientWidth: width, clientHeight: height } = this.canvas_;
    const scene = { ...shared, cables: this.cables_, eye: this.eye_, width, height, isAll: this.look_.isAll };
    this.dot_.point({ ...scene, cableAt: (x, y) => rooms.cableAt(x, y), unitAt: (x, y) => rooms.unitAt(x, y), lampsOf: (unit) => rooms.lampsOf(unit) }, performance.now());
  }

  /** The lamps of the unit whose button has the focus, in words: a keyboard and a gamepad point at nothing in the picture */
  private focusedLamps_(): string {
    const button = document.activeElement;
    if (!(button instanceof HTMLElement) || !this.el.contains(button)) return '';
    const { spot, control } = button.dataset;
    const id = spot ?? ROOM_CONTROLS.find((c) => c.id === control)?.spot;
    const part = SPOTS.find((s) => s.id === id)?.part;
    const words = (part && this.rooms_?.lampsOf?.(part)) || '';
    // The layer in the picture is hidden from screen readers
    if (button.ariaDescription !== (words || null)) button.ariaDescription = words || null;

    return ['keys', 'pad'].includes(this.input_.device) ? words : '';
  }

  private place_({ at, corners }: Tag, button: HTMLButtonElement): void {
    const points = (corners ?? [at]).map((p) => new Vector3(...p).project(this.eye_));
    const isOut = points.some(({ x, y, z }) => z > 1 || Math.abs(x) > 0.97 || Math.abs(y) > 0.9);
    if (button.hidden !== isOut) button.hidden = isOut;
    if (isOut) return;
    const xs = points.map(({ x }) => (x + 1) * 50);
    const ys = points.map(({ y }) => (1 - y) * 50);
    button.style.left = `${Math.min(...xs)}%`;
    button.style.top = `${Math.min(...ys)}%`;
    if (!corners) return;
    button.style.width = `${Math.max(...xs) - Math.min(...xs)}%`;
    button.style.height = `${Math.max(...ys) - Math.min(...ys)}%`;
  }
}
