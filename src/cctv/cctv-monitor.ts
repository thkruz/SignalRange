import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { Logger } from '@app/logging/logger';
import { ImmersiveView } from '@app/presentation/immersive-view';
import { type CctvWeatherEvent, cctvConditions } from './cctv-conditions';
import type { CctvSite } from './cctv-sites';
import type { IndoorScene } from './indoor/indoor-scene';
import { SPOTS } from './indoor/spots';
import type { UnitState } from './indoor/unit-behavior';
import type { CctvScene } from './scene/cctv-scene';
import { PartTour } from './training/part-tour';
import { partViewsFor } from './training/part-views';
import './cctv-monitor.css';

/** What the monitor needs from the game, read fresh for every picture */
export interface CctvReading {
  /** Degrees: where the dish really is, not where it was told to go */
  azimuth: number;
  elevation: number;
  polarization: number;
  /** Without the control unit there are no angles to print; the camera has its own supply */
  isPowered: boolean;
  /** Scenario time shown on the picture, ms */
  clockMs: number;
  /** Time the machinery runs on, ms */
  runMs: number;
  events: readonly CctvWeatherEvent[];
  windMps: number;
  /** Signal the ice on this dish costs, dB */
  iceDb: number;
  /** What the equipment indoors shows, by unit; asked for only while somebody is inside */
  rooms?(): Readonly<Record<string, UnitState>>;
}

/** Steps a slow computer takes down: contact shading off, then a smaller and slower picture */
const QUALITY = [
  { hasContactShading: true, scale: 1.5, fps: 30 },
  { hasContactShading: false, scale: 1, fps: 20 },
  { hasContactShading: false, scale: 0.6, fps: 8 },
] as const;
/** The small picture on the console needs no more than this */
const SMALL_FPS = 12;
/** Looking around by hand needs a smoother picture than a camera gives */
const INSIDE_FPS = 60;
/** Radians the head turns when the pointer crosses the whole screen */
const LOOK_ACROSS = 1.47;
/** A picture that holds the browser up longer than this is too costly, ms */
const SLOW_MS = 45;
const READOUT_MS = 250;
/** The rooms are made ready this long after the yard is on the screen */
const ROOMS_AFTER_MS = 1500;
/** Slower than this is tracking or wind, not a slew, degrees per second */
const SLEW_DEG_S = 0.05;
/** Ice that costs this much signal hides the paint, dB */
const HEAVY_ICE_DB = 3;
/** Radians the view turns when the pointer crosses the whole screen */
const LEAN_ACROSS = 1.6;
const MAX_PICTURE = { width: 1920, height: 1080 };

const prefersStill = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * The yard monitor on the antenna console: a small screen that shows the real dish moving. Pressing the screen brings
 * it up fullscreen. The 3D code and models load only when the monitor is first seen, and go when it leaves the page.
 */
export class CctvMonitor {
  readonly el: HTMLElement;
  private readonly immersive_ = new ImmersiveView();
  private readonly canvas_: HTMLCanvasElement;
  private readonly screen_: HTMLButtonElement;
  private readonly camButtons_: HTMLButtonElement[];
  private readonly closeUps_: HTMLButtonElement;
  private readonly insideButton_: HTMLButtonElement;
  private readonly spotButtons_: HTMLButtonElement[];
  private readonly note_: HTMLElement;
  private readonly tour_: PartTour;
  private readonly osd_: Record<'camera' | 'date' | 'time' | 'pointing' | 'message', HTMLElement>;
  private scene_: CctvScene | null = null;
  /** The rooms, while somebody is in them */
  private rooms_: IndoorScene | null = null;
  /** Counts the times the view was changed, so rooms that finish loading too late do not take it over */
  private visit_ = 0;
  private camera_ = 0;
  private frame_ = 0;
  private hasStarted_ = false;
  /** Counts the connections, so one that was cut while loading does not take the place of the next */
  private connections_ = 0;
  private isBackInside_ = false;
  private liveSinceMs_ = Number.POSITIVE_INFINITY;
  private isDisposed_ = false;
  private lastDrawMs_ = 0;
  private lastFrameMs_ = 0;
  private didJustDraw_ = false;
  private slowness_ = 0;
  private quality_ = 0;
  private size_ = { width: 0, height: 0 };
  private lastReadoutMs_ = Number.NEGATIVE_INFINITY;
  private lastPointing_: { azimuth: number; elevation: number; runMs: number } | null = null;

  constructor(
    private readonly site_: CctvSite,
    private readonly stationId_: string,
    private readonly read_: () => CctvReading
  ) {
    this.el = document.createElement('section');
    this.el.className = 'cctv';
    this.el.setAttribute('aria-label', 'Yard camera monitor');
    this.el.innerHTML = html`
      <div class="cctv-glass">
      <button type="button" class="cctv-screen" aria-label="Look closer at the yard camera">
        <canvas class="cctv-picture"></canvas>
        <span class="cctv-osd cctv-osd-camera"></span>
        <span class="cctv-osd cctv-osd-clock"><span class="cctv-osd-date"></span><span class="cctv-osd-time"></span></span>
        <span class="cctv-osd cctv-osd-pointing"></span>
        <span class="cctv-message">CONNECTING</span>
      </button>
      <p class="cctv-note" role="status"></p>
      <div class="cctv-spots" role="group" aria-label="Where to stand">
        ${SPOTS.map(({ id, button }) => `<button type="button" class="cctv-cam" data-spot="${id}">${button}</button>`).join('')}
      </div>
      </div>
      <div class="cctv-chin">
        <span class="cctv-brand">KRUCZEK LABS</span>
        <div class="cctv-cams" role="group" aria-label="Camera">
          <button type="button" class="cctv-cam cctv-close-ups" title="Close-ups of the parts (C)" aria-pressed="false">Close-ups</button>
          <button type="button" class="cctv-cam cctv-inside" title="Go inside the shelter (I)" aria-pressed="false" hidden>Inside</button>
          ${this.site_.cameras.map(({ button }, i) => `<button type="button" class="cctv-cam" data-cam="${i}" title="${button} camera" aria-label="Camera ${i + 1}: ${button}">${i + 1}</button>`).join('')}
        </div>
      </div>
    `;
    this.screen_ = qs<HTMLButtonElement>('.cctv-screen', this.el);
    this.canvas_ = qs<HTMLCanvasElement>('.cctv-picture', this.el);
    this.camButtons_ = [...this.el.querySelectorAll<HTMLButtonElement>('[data-cam]')];
    this.osd_ = {
      camera: qs('.cctv-osd-camera', this.el),
      date: qs('.cctv-osd-date', this.el),
      time: qs('.cctv-osd-time', this.el),
      pointing: qs('.cctv-osd-pointing', this.el),
      message: qs('.cctv-message', this.el),
    };
    this.closeUps_ = qs<HTMLButtonElement>('.cctv-close-ups', this.el);
    this.insideButton_ = qs<HTMLButtonElement>('.cctv-inside', this.el);
    this.spotButtons_ = [...this.el.querySelectorAll<HTMLButtonElement>('[data-spot]')];
    this.note_ = qs('.cctv-note', this.el);
    this.tour_ = new PartTour(partViewsFor(this.site_), (view) => {
      this.scene_?.inspect(view, prefersStill());
      this.lastDrawMs_ = 0;
    });
    qs('.cctv-glass', this.el).append(this.tour_.el);
    this.closeUps_.addEventListener('click', () => (this.tour_.view ? this.selectCamera(this.camera_) : this.inspect()));
    this.insideButton_.addEventListener('click', () => (this.isGoingInside_ ? this.selectCamera(this.camera_) : void this.goInside()));
    for (const button of this.spotButtons_) button.addEventListener('click', () => this.goTo_(button.dataset.spot ?? ''));
    this.screen_.addEventListener('click', () => this.focus_());
    this.screen_.addEventListener('pointerdown', ({ pointerId }) => (this.tour_.view || this.rooms_) && this.screen_.setPointerCapture(pointerId));
    this.screen_.addEventListener('pointermove', (event) => this.lean_(event));
    for (const [i, button] of this.camButtons_.entries()) button.addEventListener('click', () => this.selectCamera(i));
    this.el.addEventListener('keydown', (event) => this.onKey_(event));
    this.canvas_.addEventListener('webglcontextlost', (event) => this.lose_(event));
    this.canvas_.addEventListener('webglcontextrestored', () => {
      if (!this.isDisposed_ && !this.scene_) this.connect_();
    });
    this.selectCamera(0);
    this.frame_ = requestAnimationFrame(this.tick_);
  }

  selectCamera(index: number): void {
    const camera = this.site_.cameras[index];
    if (!camera) return;
    this.endTour_();
    this.comeOut_();
    this.camera_ = index;
    this.osd_.camera.textContent = camera.label;
    for (const [i, button] of this.camButtons_.entries()) button.setAttribute('aria-pressed', String(i === index));
    this.scene_?.setCamera(camera);
    this.lastDrawMs_ = 0; // the new picture comes up at once
  }

  /** Walk up to a part and explain it, fullscreen. Without an id: where the last visit ended. False when it is not at this station. */
  inspect(partId?: string): boolean {
    if (!this.tour_.open(partId)) return false;
    this.comeOut_();
    this.scene_?.inspect(this.tour_.view, true);
    this.focus_();
    this.el.classList.add('is-close-up');
    this.closeUps_.setAttribute('aria-pressed', 'true');
    for (const button of this.camButtons_) button.setAttribute('aria-pressed', 'false');

    return true;
  }

  /** Walk into the shelter, fullscreen. False when this station has no rooms to show, or they could not be loaded. */
  async goInside(): Promise<boolean> {
    if (!this.site_.rooms || !this.scene_) return false;
    this.endTour_();
    const visit = ++this.visit_;
    this.focus_();
    this.insideButton_.setAttribute('aria-pressed', 'true');
    for (const button of this.camButtons_) button.setAttribute('aria-pressed', 'false');
    this.note_.textContent = 'Opening the door';
    try {
      const rooms = await this.scene_.enter();
      if (visit !== this.visit_ || this.isDisposed_) {
        // Somebody chose another view meanwhile
        if (!this.isGoingInside_) this.scene_?.leave();
        return false;
      }
      this.rooms_ = rooms;
      this.note_.textContent = '';
      this.el.classList.add('is-inside');
      this.goTo_(SPOTS[0].id, true);
      this.syncReadouts_();

      return true;
    } catch (error) {
      if (visit !== this.visit_ || this.isDisposed_) return false;
      Logger.warn(`The shelter has no picture: ${error instanceof Error ? error.message : String(error)}`);
      this.selectCamera(this.camera_);
      this.note_.textContent = 'The rooms cannot be shown. The yard cameras still work.';

      return false;
    }
  }

  private get isGoingInside_(): boolean {
    return this.insideButton_.getAttribute('aria-pressed') === 'true';
  }

  private goTo_(spot: string, isStill = false): void {
    this.rooms_?.walk.go(spot, isStill || prefersStill());
    this.markSpot_();
  }

  private markSpot_(): void {
    for (const button of this.spotButtons_) button.setAttribute('aria-pressed', String(button.dataset.spot === this.rooms_?.walk.spot.id));
  }

  private comeOut_(): void {
    this.visit_++;
    this.note_.textContent = '';
    this.insideButton_.setAttribute('aria-pressed', 'false');
    if (!this.rooms_) return;
    this.rooms_ = null;
    this.el.classList.remove('is-inside');
    this.scene_?.leave();
  }

  private endTour_(): void {
    if (!this.tour_.view) return;
    this.tour_.close();
    this.el.classList.remove('is-close-up');
    this.closeUps_.setAttribute('aria-pressed', 'false');
    this.scene_?.inspect(null);
  }

  private lean_({ buttons, movementX, movementY }: PointerEvent): void {
    if (!(buttons & 1)) return;
    if (this.rooms_) {
      const turn = LOOK_ACROSS / Math.max(1, this.screen_.clientWidth);
      this.rooms_.walk.look(movementX * turn, movementY * turn);
      return;
    }
    if (!this.tour_.view) return;
    const scale = LEAN_ACROSS / Math.max(1, this.screen_.clientWidth);
    this.scene_?.lean(-movementX * scale, movementY * scale);
  }

  /** Put the monitor back on the console */
  stepBack(): void {
    if (!this.immersive_.isOpen()) return;
    if (this.tour_.view || this.isGoingInside_) this.selectCamera(this.camera_);
    this.immersive_.close();
    this.el.classList.remove('is-focused');
    this.screen_.focus({ preventScroll: true });
  }

  dispose(): void {
    if (this.isDisposed_) return;
    this.isDisposed_ = true;
    cancelAnimationFrame(this.frame_);
    this.immersive_.close();
    this.scene_?.dispose();
    this.scene_ = null;
    this.el.remove();
  }

  private focus_(): void {
    if (this.immersive_.isOpen()) return;
    this.immersive_.open(
      this.el,
      'Yard camera monitor',
      'equipment',
      () => this.stepBack(),
      undefined,
      (content, leave) => {
        qs('.cctv-chin', content).append(leave);

        return { element: content, dispose: () => leave.remove() };
      }
    );
    this.el.classList.add('is-focused');
  }

  private onKey_(event: KeyboardEvent): void {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (/^[1-9]$/u.test(event.key)) this.selectCamera(Number(event.key) - 1);
    else if (/^c$/iu.test(event.key)) this.closeUps_.click();
    else if (/^i$/iu.test(event.key) && !this.insideButton_.hidden) this.insideButton_.click();
    else if (this.rooms_ && /^Arrow(?:Left|Right)$/u.test(event.key)) {
      this.rooms_.walk.step(event.key === 'ArrowRight' ? 1 : -1, prefersStill());
      this.markSpot_();
    } else if (this.tour_.view && event.key === 'ArrowRight') this.tour_.step(1);
    else if (this.tour_.view && event.key === 'ArrowLeft') this.tour_.step(-1);
  }

  private readonly tick_ = (now: number): void => {
    // The console drops a tab's page without telling it, so the monitor watches for that itself
    if (!this.el.isConnected) {
      this.dispose();
      return;
    }
    this.frame_ = requestAnimationFrame(this.tick_);
    const hold = now - this.lastFrameMs_;
    this.lastFrameMs_ = now;
    if (this.didJustDraw_) this.watchSpeed_(hold);
    this.didJustDraw_ = false;
    if (!this.isOnScreen_()) return;
    if (!this.hasStarted_) this.connect_();
    if (now - this.lastReadoutMs_ >= READOUT_MS) {
      this.lastReadoutMs_ = now;
      this.syncReadouts_();
    }
    const { fps } = QUALITY[this.quality_];
    const most = this.rooms_ && this.quality_ === 0 ? INSIDE_FPS : fps;
    const wait = 1000 / (this.immersive_.isOpen() ? most : Math.min(fps, SMALL_FPS));
    // On a computer that can hardly draw the yard, the rooms wait until somebody wants them
    if (now - this.liveSinceMs_ >= ROOMS_AFTER_MS && this.quality_ === 0) {
      this.liveSinceMs_ = Number.POSITIVE_INFINITY;
      void this.scene_?.prepareRooms();
    }
    if (!this.scene_ || now - this.lastDrawMs_ < wait - 4) return;
    const dt = Math.min((now - this.lastDrawMs_) / 1000, 0.2);
    this.lastDrawMs_ = now;
    this.didJustDraw_ = true;
    this.fit_();
    const { azimuth, elevation, polarization } = this.read_();
    this.scene_.setPose(azimuth, elevation, polarization);
    this.scene_.draw(dt);
    const { view } = this.tour_;
    if (view) this.tour_.drawLabels(this.scene_.locate(view.labels));
  };

  private isOnScreen_(): boolean {
    const box = this.screen_.getBoundingClientRect();

    return box.width > 0 && box.bottom > 0 && box.top < window.innerHeight;
  }

  private connect_(): void {
    this.hasStarted_ = true;
    this.load_().catch((error: unknown) => {
      if (this.isDisposed_) return;
      Logger.warn(`Yard camera has no picture: ${error instanceof Error ? error.message : String(error)}`);
      this.osd_.message.textContent = 'NO VIDEO';
    });
  }

  /** The graphics driver took the picture away. The browser says when it can be drawn again. */
  private lose_(event: Event): void {
    if (this.isDisposed_) return;
    event.preventDefault(); // without this there is no second chance
    this.connections_++;
    this.isBackInside_ ||= this.isGoingInside_;
    this.liveSinceMs_ = Number.POSITIVE_INFINITY;
    this.comeOut_();
    this.scene_?.dispose(true);
    this.scene_ = null;
    this.insideButton_.hidden = true;
    this.el.classList.remove('is-live');
    this.osd_.message.textContent = 'NO VIDEO';
  }

  private async load_(): Promise<void> {
    const connection = ++this.connections_;
    // Look before loading some 10 MB: a computer without hardware 3D cannot show it
    const probe = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    if (!probe) throw new Error('this browser has no hardware 3D');
    probe.getExtension('WEBGL_lose_context')?.loseContext();
    const { CctvScene: Scene } = await import('./scene/cctv-scene');
    const scene = await Scene.create(this.canvas_, this.site_);
    if (this.isDisposed_ || connection !== this.connections_) {
      scene.dispose(!this.isDisposed_);
      return;
    }
    this.scene_ = scene;
    this.size_ = { width: 0, height: 0 };
    scene.setCamera(this.site_.cameras[this.camera_]);
    if (this.tour_.view) scene.inspect(this.tour_.view, true);
    scene.setContactShading(QUALITY[this.quality_].hasContactShading);
    this.syncReadouts_();
    this.el.classList.add('is-live');
    this.insideButton_.hidden = !(await this.hasRooms_()) || this.scene_ !== scene;
    if (this.insideButton_.hidden) return;
    this.liveSinceMs_ = performance.now();
    if (this.isBackInside_ && !this.tour_.view) void this.goInside();
    this.isBackInside_ = false;
  }

  /** The rooms are files of their own, which a copy of the game may be without. A server may answer with its start page. */
  private async hasRooms_(): Promise<boolean> {
    if (!this.site_.rooms) return false;
    const response = await fetch(`/cctv/${this.site_.rooms}rooms.json`, { method: 'HEAD' }).catch(() => null);

    return response?.ok === true && /json/u.test(response.headers.get('content-type') ?? '');
  }

  private syncReadouts_(): void {
    const reading = this.read_();
    if (this.rooms_) this.scene_?.setRooms(reading.rooms?.() ?? {}, reading.clockMs);
    this.scene_?.setConditions(cctvConditions(this.site_, reading.clockMs, reading.events, reading.windMps), Math.min(1, reading.iceDb / HEAVY_ICE_DB));
    const [date, time] = new Date(reading.clockMs).toISOString().split('T');
    this.osd_.date.textContent = `${date}  `;
    this.osd_.time.textContent = time.slice(0, 8);
    if (!reading.isPowered) {
      this.osd_.pointing.textContent = `${this.stationId_}  NO ACU DATA`;
      return;
    }
    const az = (((reading.azimuth % 360) + 360) % 360).toFixed(1).padStart(5, '0');
    const el = reading.elevation.toFixed(1).padStart(4, '0');
    this.osd_.pointing.textContent = `${this.stationId_}  AZ ${az}  EL ${el}  ${this.isSlewing_(reading) ? 'SLEWING' : 'HOLD'}`;
  }

  private isSlewing_({ azimuth, elevation, runMs }: CctvReading): boolean {
    const last = this.lastPointing_;
    this.lastPointing_ = { azimuth, elevation, runMs };
    if (!last || runMs <= last.runMs) return false;
    const moved = Math.max(Math.abs(azimuth - last.azimuth), Math.abs(elevation - last.elevation));

    return (moved * 1000) / (runMs - last.runMs) > SLEW_DEG_S;
  }

  /** Match the picture to the screen, in real pixels */
  private fit_(): void {
    const scale = Math.min(window.devicePixelRatio || 1, QUALITY[this.quality_].scale);
    const shrink = Math.min(1, MAX_PICTURE.width / (this.screen_.clientWidth * scale), MAX_PICTURE.height / (this.screen_.clientHeight * scale));
    const width = Math.max(2, Math.round(this.screen_.clientWidth * scale * shrink));
    const height = Math.max(2, Math.round(this.screen_.clientHeight * scale * shrink));
    if (width === this.size_.width && height === this.size_.height) return;
    this.size_ = { width, height };
    this.scene_?.resize(width, height);
  }

  private watchSpeed_(holdMs: number): void {
    // Loading the rooms holds the browser up once, which says nothing about how fast it draws
    if ((this.isGoingInside_ && !this.rooms_) || this.scene_?.isPreparing) return;
    this.slowness_ += (Math.min(holdMs, 250) - this.slowness_) * 0.05;
    if (this.slowness_ < SLOW_MS || this.quality_ === QUALITY.length - 1) return;
    this.quality_++;
    this.slowness_ = 0;
    this.scene_?.setContactShading(QUALITY[this.quality_].hasContactShading);
  }
}
