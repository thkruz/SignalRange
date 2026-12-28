/**
 * @file stage - The one 3D picture that every view of a place shares
 * @description Whoever attached last holds the picture, and the camera walks from one view to the other. It draws only when
 * something changed, and looks at what can be clicked once the camera is still.
 */

import { AutoQuality, type AutoStep, MISSES_60_MS } from '@app/graphics/auto-quality';
import { frameLimit, inPace, shortestWait } from '@app/graphics/frame-limit';
import { hasBuiltInGraphics } from '@app/graphics/graphics-check';
import { type GraphicsSettings, PRESETS } from '@app/graphics/graphics-settings';
import { type LoadWatch, watchLoad } from '@app/graphics/load-limit';
import { tellPictureLost } from '@app/graphics/lost-picture';
import { pixelRatio } from '@app/graphics/picture-size';
import { type Pose, turned, viewProjection, walk } from './camera';
import type { Area } from './pick-areas';
import type { OutlinePoints, Sight } from './placement';
import { projectPoint, type Vec3 } from './projection';
import { Steer } from './steer';

export interface StageClient {
  /** The picture fills this element */
  host: HTMLElement;
  /** The camera moved or the picture changed size: place the overlay again */
  moved: () => void;
  /** The picture came back after another view was closed */
  returned?: () => void;
}

/** What has to be done again: nothing, the picture, or also finding out what can be picked */
export type SceneChange = 'none' | 'picture' | 'things';

const PLAIN: GraphicsSettings = { ...PRESETS.medium, density: 2 };
const SIMPLE: GraphicsSettings = { ...PLAIN, fullLight: false, extras: false };

/**
 * What Automatic chooses from, from the best picture to the cheapest: effects go first, sharpness only where the pace is a
 * little below 60 FPS. The smallest picture has smooth edges again: thin ropes break into dots there, and they cost little.
 */
export const QUALITY: readonly AutoStep[] = [
  { settings: PRESETS.high, preset: 'high', slowMs: MISSES_60_MS },
  { settings: { ...PRESETS.high, contactShading: false }, preset: 'medium', slowMs: MISSES_60_MS },
  { settings: PLAIN, preset: 'medium', slowMs: MISSES_60_MS },
  // Turning at the forward post can hold at 50 FPS indefinitely at full resolution.
  { settings: SIMPLE, preset: 'low', slowMs: 18.5 },
  { settings: { ...SIMPLE, scale: 0.8, edges: 0 }, preset: 'potato', slowMs: 28 },
  { settings: { ...SIMPLE, scale: 0.64, edges: 0 }, preset: 'potato', slowMs: 33 },
  { settings: { ...SIMPLE, scale: 0.512 }, preset: 'potato', slowMs: 0 },
];
/** More real pixels than this are too many to begin with on built-in graphics */
const BUILT_IN_PIXELS = 2_200_000;

/** Where built-in graphics begin on this screen: without effects, in simple light, and about 1080p at most */
export function firstQuality(): number {
  if (!hasBuiltInGraphics()) return 0;
  const { innerWidth: width, innerHeight: height } = window;
  const pixels = width * height * pixelRatio(width, height, 2) ** 2;
  const fits = QUALITY.findIndex(({ settings: { scale, fullLight } }) => !fullLight && pixels * scale ** 2 <= BUILT_IN_PIXELS);

  return fits < 0 ? QUALITY.length - 1 : fits;
}

/** A scene that can be shown on a stage */
export interface StageScene<State> {
  readonly canvas: HTMLCanvasElement;
  setState(state: State): SceneChange;
  resize(width: number, height: number): void;
  /** `within` goes from 0 to 1 while the eye gets used to being indoors */
  draw(pose: Pose, within: number, seconds: number): void;
  /** Find out what is in front at every pixel of the picture drawn last; `standing` when it is no close look. `areas` and `seen` tell it once the promise is kept. */
  look(standing: boolean): void | Promise<void>;
  areas(keys: readonly string[]): ReadonlyMap<string, Area>;
  pointsOf(part: string): readonly Vec3[];
  highlight(keys: readonly string[]): void;
  softenOutline?(isSoft: boolean): void;
  /** Which of the targets asked for last was in front at a place (0..1) on the picture looked at last */
  seen?(x: number, y: number): string | null;
  /** Fewer pixels and less shading on a slow computer, from the next drawing on */
  setQuality?(quality: GraphicsSettings): void;
  dispose(): void;
}

/** Which scenes a stage can show, by site */
export interface StageSites<Site extends string, State, Scene extends StageScene<State>> {
  /** Null when this machine has no real 3D hardware. Call `step` whenever the loading gets further. */
  open(site: Site, state: State, step: (phase: string) => void): Promise<Scene | null>;
  /** The points to walk through between two places, such as a door */
  route?(site: Site, from: Vec3, to: Vec3): Vec3[];
  /** False where the air moves (grass, weather): drawn all the time, at half rate. Everywhere by default. */
  isIndoors?(site: Site, at: Vec3): boolean;
}

/** Give up on a scene that gets no further for this long */
const LOAD_LIMIT_MS = 45_000;
/** Free the graphics memory this long after the last view closed */
const IDLE_MS = 60_000;
const DRAG_YAW = 0.62;
const DRAG_PITCH = 0.28;
/** After a drag the picture has to be still this long before the outlines are taken again */
const STILL_MS = 100;
/** How far up and down a head turns, radians; `turned` has the same limit */
const NECK = 1.45;
/** While the head turns far, look again at what is in front this often */
const GLANCE_MS = 220;
/** The graphics card gave no answer: ask again after this long */
const LOOK_AGAIN_MS = 1000;
/** Thin and small things under the dot count from this many pixels away */
const NEAR_DOT = [6, 12];

const clamp = (v: number, m: number): number => Math.max(-m, Math.min(m, v));

export class SceneStage<Site extends string, State, Scene extends StageScene<State> = StageScene<State>> {
  protected scene_: Scene | null = null;
  private site_: Site | null = null;
  protected status_: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  private readonly clients_: StageClient[] = [];
  private readonly listeners_ = new Set<() => void>();
  private pose_: Pose | null = null;
  private flight_: { start: number; seconds: number; at: (t: number) => Pose; end: Pose } | null = null;
  private drag_ = [0, 0];
  /** Smooth turning, when a view asked for it */
  private steer_: Steer | null = null;
  private isCut_: () => boolean = () => false;
  private isHeld_ = false;
  private lit_: readonly string[] = [];
  private isSoft_ = false;
  /** From where, and how wide, the picture was that `seen` answers about */
  private glanced_: { pose: Pose; aspect: number; at: number } | null = null;
  private isGlance_ = false;
  /** A look at the scene that the graphics card still works on */
  private looking_: object | null = null;
  /** Changes when the camera moves, so that a look from before is not taken for one from here */
  private turn_ = 0;
  /** Where the player looked when another view went in front */
  private readonly left_ = new WeakMap<StageClient, readonly [number, number]>();
  /** What the player sees from here; null while the camera moves */
  private sight_: Sight | null = null;
  /** The time from which the scene has to be looked at again, null when that is done */
  private lookAt_: number | null = 0;
  /** Milliseconds the last look took, overlay included (for checks) */
  protected lookedMs_ = 0;
  private within_ = 0;
  private dirty_ = true;
  private frame_ = 0;
  private lastDraw_ = 0;
  private lastFrame_ = 0;
  private readonly quality_ = new AutoQuality('field', QUALITY, firstQuality);
  /** Pictures drawn one after another, without a frame between them */
  private inRow_ = 0;
  private retire_: ReturnType<typeof setTimeout> | undefined;
  private attempt_ = 0;
  private watch_: LoadWatch | null = null;
  private hasError_ = false;
  /** Bring a lost picture back; for a view that cannot, the notice about it leaves this out */
  restoreLost: (() => void) | null = null;
  private readonly observer_: ResizeObserver | null = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.resized_());

  constructor(private readonly sites_: StageSites<Site, State, Scene>) {}

  /** Whether this browser can try 3D at all (jsdom and old browsers cannot) */
  static supported(): boolean {
    return typeof WebGL2RenderingContext !== 'undefined';
  }

  isReady(site: Site): boolean {
    return this.status_ === 'ready' && this.site_ === site;
  }

  isLoading(site: Site): boolean {
    return this.status_ === 'loading' && this.site_ === site;
  }

  failedOn(site: Site): boolean {
    return this.status_ === 'failed' && this.site_ === site;
  }

  /** Loading went wrong and asking again may work; false when this machine has no 3D hardware */
  canRetry(): boolean {
    return this.status_ === 'failed' && this.hasError_;
  }

  /** Hear about ready and failed; returns the unsubscribe function */
  onStatus(listener: () => void): () => void {
    this.listeners_.add(listener);

    return () => this.listeners_.delete(listener);
  }

  /** Start loading a site, or try again after a failure; safe to call again */
  load(site: Site, state: State): void {
    if (!SceneStage.supported() || (this.site_ === site && (this.status_ === 'loading' || this.status_ === 'ready'))) {
      return;
    }
    // The scene before this one was to go a while after its last view closed. That would take this one with it.
    clearTimeout(this.retire_);
    this.drop_();
    this.site_ = site;
    this.status_ = 'loading';
    this.hasError_ = false;
    const attempt = ++this.attempt_;
    let over = false;
    const finish = (scene: Scene | null, isError = false): void => {
      if (over || this.attempt_ !== attempt || this.site_ !== site) {
        scene?.dispose();

        return;
      }
      over = true;
      this.watch_?.stop();
      this.hasError_ = isError;
      this.scene_ = scene;
      if (this.isSoft_) scene?.softenOutline?.(true);
      this.inRow_ = 0;
      scene?.setQuality?.(this.quality_.settings);
      this.blink_();
      this.status_ = scene ? 'ready' : 'failed';
      scene?.canvas.addEventListener('webglcontextlost', () => this.lost_(scene));
      this.tell_();
      this.seat_();
      // Whoever asked has gone: free the scene as a last detach does
      if (scene && this.clients_.length === 0) this.retireLater_();
    };
    this.watch_?.stop();
    const watch = watchLoad(LOAD_LIMIT_MS, (phase) => {
      console.warn(`3D stopped loading at: ${phase}`);
      finish(null, true);
    });
    this.watch_ = watch;
    this.sites_
      .open(site, state, watch.step)
      .then((scene) => finish(scene))
      .catch((error: unknown) => {
        console.warn('3D is not available:', error);
        finish(null, true);
      });
  }

  private lost_(scene: Scene): void {
    if (this.scene_ !== scene) {
      return;
    }
    scene.canvas.remove();
    this.scene_ = null;
    this.status_ = 'failed';
    this.hasError_ = true;
    this.tell_();
    const restore = this.restoreLost;
    tellPictureLost({ goOn: 'Go on without 3D', restore: restore ? { label: 'Show it again', run: restore } : undefined });
  }

  private tell_(): void {
    for (const listener of [...this.listeners_]) listener();
  }

  /** Take the picture; the last to attach is in front until it detaches */
  attach(client: StageClient): void {
    clearTimeout(this.retire_);
    if (!this.clients_.includes(client)) {
      const front = this.front_();
      if (front && this.steer_) this.left_.set(front, [this.drag_[0], this.drag_[1]]);
      this.clients_.push(client);
      this.observer_?.observe(client.host);
    }
    this.seat_();
  }

  detach(client: StageClient): void {
    const i = this.clients_.indexOf(client);
    if (i < 0) {
      return;
    }
    const wasFront = this.isFront(client);
    this.clients_.splice(i, 1);
    this.observer_?.unobserve(client.host);
    this.highlight([]);
    if (wasFront) {
      this.scene_?.canvas.remove();
      this.seat_();
      this.front_()?.returned?.();
    }
    if (this.clients_.length === 0) this.retireLater_();
  }

  private retireLater_(): void {
    clearTimeout(this.retire_);
    this.retire_ = setTimeout(() => {
      this.drop_();
      this.status_ = 'idle';
      this.site_ = null;
    }, IDLE_MS);
  }

  isFront(client: StageClient): boolean {
    return this.clients_[this.clients_.length - 1] === client;
  }

  private front_(): StageClient | undefined {
    return this.clients_[this.clients_.length - 1];
  }

  /** False while a paper or another full screen object covers the site: the scene then waits, and looks again on return */
  private onView_(): boolean {
    const host = this.front_()?.host;

    return host !== undefined && host.clientWidth >= 8 && host.clientHeight >= 8;
  }

  private seat_(): void {
    const front = this.front_();
    const canvas = this.scene_?.canvas;
    if (front && canvas && canvas.parentElement !== front.host) {
      canvas.classList.add('site3d-canvas');
      canvas.setAttribute('aria-hidden', 'true');
      front.host.prepend(canvas);
    }
    this.dirty_ = true;
    this.start_();
  }

  /** The camera moved: nothing is known about what can be clicked until it is still for `wait` */
  private blink_(wait = 0): void {
    this.sight_ = null;
    this.turn_++;
    this.lookAt_ = performance.now() + wait;
  }

  private resized_(): void {
    this.dirty_ = true;
    this.blink_();
    this.front_()?.moved();
  }

  readonly parts: OutlinePoints = Object.assign((part: string) => this.scene_?.pointsOf(part) ?? [], { sight: () => this.sight_ });

  /** Where the eye is now, or where it will be when nothing is set yet */
  pose(): Pose | null {
    return this.pose_ && (this.drag_[0] || this.drag_[1]) ? turned(this.pose_, this.drag_[0], this.drag_[1]) : this.pose_;
  }

  /** Walk to a pose, through the door when there is one in between */
  goTo(pose: Pose, instant = false): void {
    const from = this.pose();
    this.drag_ = [0, 0];
    this.steer_?.reset();
    this.dirty_ = true;
    this.blink_();
    if (!from || instant || !this.scene_ || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.flight_ = null;
      this.pose_ = pose;
      this.within_ = this.indoors_() ? 1 : 0;
      this.front_()?.moved();
    } else {
      this.pose_ = from;
      this.flight_ = { start: performance.now(), end: pose, ...walk(from, pose, this.site_ === null ? [] : (this.sites_.route?.(this.site_, from.from, pose.from) ?? [])) };
    }
    this.start_();
  }

  private indoors_(): boolean {
    return this.pose_ !== null && this.site_ !== null && (this.sites_.isIndoors?.(this.site_, this.pose_.from) ?? true);
  }

  /** The camera moves, or what can be clicked is not known yet */
  isBusy(): boolean {
    return this.isWalking() || (this.status_ === 'ready' && (this.lookAt_ !== null || this.looking_ !== null) && this.onView_());
  }

  isWalking(): boolean {
    return this.flight_ !== null;
  }

  /** Look around (or walk around a close-up): fractions of the picture's size since the last call */
  drag(dx: number, dy: number): void {
    if (this.flight_ || !this.pose_) {
      return;
    }
    const k = this.pose_.pivot ? 2.2 : (this.pose_.fov * Math.PI) / 180;
    if (this.steer_) {
      this.isHeld_ = true;
      this.push_((this.pose_.pivot ? -dx : dx) * k, dy * k * (this.pose_.pivot ? 0.7 : 1));

      return;
    }
    this.drag_ = [clamp(this.drag_[0] + (this.pose_.pivot ? -dx : dx) * k, DRAG_YAW), clamp(this.drag_[1] + dy * k * 0.7, DRAG_PITCH)];
    this.dirty_ = true;
    this.blink_(STILL_MS);
    this.front_()?.moved();
  }

  /**
   * Turn smoothly, with soft stops and a short glide after a drag; null for the plain drag. Standing, the head then turns all
   * the way round. `isCut` says when movements are cut short (reduced motion).
   */
  useSteer(isCut: (() => boolean) | null): void {
    if ((this.steer_ !== null) === (isCut !== null)) {
      return;
    }
    this.steer_ = isCut ? new Steer() : null;
    this.isCut_ = isCut ?? this.isCut_;
    this.drag_ = [0, 0];
    this.dirty_ = true;
    this.blink_();
  }

  get isSmooth(): boolean {
    return this.steer_ !== null;
  }

  /** Turn the head by an angle (free look), radians */
  look(yaw: number, pitch: number): void {
    if (this.steer_ && !this.flight_ && this.pose_ && !this.pose_.pivot) this.push_(yaw, pitch);
  }

  /** Back to a place, looking where the player looked when another view went in front */
  returnTo(client: StageClient, pose: Pose): void {
    const [yaw, pitch] = this.left_.get(client) ?? [0, 0];
    this.goTo(pose.pivot ? pose : turned(pose, yaw, pitch));
  }

  private push_(yaw: number, pitch: number): void {
    const pose = this.pose_;
    if (!this.steer_ || !pose) {
      return;
    }
    this.steer_.push([yaw, pitch], ...this.bounds_(pose));
  }

  private bounds_(pose: Pose): [limits: [number, number], hard?: [number, number]] {
    return pose.pivot
      ? [[DRAG_YAW, DRAG_PITCH]]
      : [
          [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
          [-NECK - pose.pitch, NECK - pose.pitch],
        ];
  }

  /**
   * The target at a place (0..1) on the picture, also while the head turns: the last look at the scene is a picture from the
   * same eye, so the direction finds its place in it. Null when nothing is there or it is not known yet.
   */
  aim(x = 0.5, y = 0.5): string | null {
    const [pose, last, scene, host] = [this.pose(), this.glanced_, this.scene_, this.front_()?.host];
    if (!pose || !last || !scene?.seen || !host || this.flight_ || last.pose.from.some((v, i) => Math.abs(v - pose.from[i]) > 1e-6)) {
      return null;
    }
    const [w, h] = [host.clientWidth || 1, host.clientHeight || 1];
    const up = Math.tan((pose.fov * Math.PI) / 360);
    const around = [[0, 0], ...NEAR_DOT.flatMap((r) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [r * Math.cos((i * Math.PI) / 4), r * Math.sin((i * Math.PI) / 4)]))];
    const matrix = viewProjection(last.pose, last.aspect);
    const [cy, sy, cp, sp] = [Math.cos(pose.yaw), Math.sin(pose.yaw), Math.cos(pose.pitch), Math.sin(pose.pitch)];
    for (const [i, [px, py]] of around.entries()) {
      const a = (2 * (x + px / w) - 1) * up * (w / h);
      const b = (1 - 2 * (y + py / h)) * up;
      const dir = [cy * a + sy * sp * b - sy * cp, cp * b + sp, -sy * a + cy * sp * b - cy * cp];
      const at = projectPoint(matrix, [pose.from[0] + dir[0], pose.from[1] + dir[1], pose.from[2] + dir[2]]);
      if (!at || at[0] < 0 || at[0] >= 1 || at[1] < 0 || at[1] >= 1) {
        if (i === 0) {
          this.isGlance_ = performance.now() - last.at > GLANCE_MS;

          return null;
        }
        continue;
      }
      const key = scene.seen(at[0], at[1]);
      if (key) {
        return key;
      }
    }

    return null;
  }

  /** The player let go: do not wait to see if the drag goes on */
  settle(): void {
    if (this.steer_ && this.pose_) {
      if (this.isHeld_) this.steer_.release(...this.bounds_(this.pose_));
      this.isHeld_ = false;
      if (this.steer_.isMoving) {
        return;
      }
    }
    if (this.lookAt_ !== null) {
      this.lookAt_ = 0;
    }
  }

  /** Look straight ahead again */
  recenter(): void {
    if (this.pose_ && (this.drag_[0] || this.drag_[1]) && !this.flight_) {
      this.goTo(this.pose_);
    }
  }

  setState(state: State): void {
    this.changed(this.scene_?.setState(state) ?? 'none');
  }

  /** What is lit now */
  get lit(): readonly string[] {
    return this.lit_;
  }

  /** A thin quiet line around what is pointed at, instead of the strong yellow one */
  softenOutline(isSoft: boolean): void {
    this.isSoft_ = isSoft;
    this.scene_?.softenOutline?.(isSoft);
    this.dirty_ = true;
  }

  highlight(parts: readonly string[]): void {
    this.lit_ = parts;
    this.scene_?.highlight(parts);
    this.dirty_ = true;
  }

  /** Something changed in the scene that its state does not say */
  changed(change: SceneChange): void {
    if (change !== 'none') {
      this.dirty_ = true;
    }
    if (change === 'things') {
      // The camera did not move: what was clickable stays so until the scene is looked at again
      this.lookAt_ ??= 0;
    }
  }

  /** Once the camera is still: find what is in front at every pixel, and place the overlay on it */
  private look_(scene: Scene, front: StageClient, now: number): void {
    const pose = this.pose();
    if (this.flight_ || this.looking_ || !pose) {
      return;
    }
    const isStill = this.lookAt_ !== null && now >= this.lookAt_;
    if (!isStill && !this.isGlance_) {
      return;
    }
    if (isStill) this.lookAt_ = null;
    this.isGlance_ = false;
    const aspect = front.host.clientWidth / Math.max(1, front.host.clientHeight);
    const turn = this.turn_;
    const mine = {};
    const done = (): void => {
      if (this.looking_ !== mine) {
        return;
      }
      this.looking_ = null;
      this.glanced_ = { pose, aspect, at: performance.now() };
      // Asked for while this look was on its way
      this.isGlance_ = false;
      this.lookedMs_ = performance.now() - now;
      if (isStill && turn === this.turn_) {
        this.sight_ = { pose, areas: (keys) => scene.areas(keys) };
        this.front_()?.moved();
      }
    };
    this.looking_ = mine;
    const wait = scene.look(!pose.pivot);
    if (!wait) {
      done();

      return;
    }
    wait.then(done).catch((error: unknown) => {
      if (this.looking_ !== mine) {
        return;
      }
      console.warn('Could not find out what is in front', error);
      this.looking_ = null;
      this.lookAt_ = performance.now() + LOOK_AGAIN_MS;
    });
  }

  private start_(): void {
    if (!this.frame_ && this.scene_ && this.clients_.length > 0) {
      this.lastFrame_ = 0;
      this.frame_ = requestAnimationFrame((t) => this.tick_(t));
    }
  }

  private tick_(now: number): void {
    this.frame_ = 0;
    const front = this.front_();
    const scene = this.scene_;
    if (!front || !scene) {
      return;
    }
    this.frame_ = requestAnimationFrame((t) => this.tick_(t));
    if (!this.onView_() || !this.pose_) {
      this.lastFrame_ = 0;

      return;
    }
    const step = this.lastFrame_ ? now - this.lastFrame_ : 16;
    if (this.lastFrame_ && step < shortestWait(frameLimit())) return;
    this.lastFrame_ = now;
    // A place that moves at half rate says nothing about the pace this computer can keep
    if (this.inRow_ > 1 ? this.quality_.watch(inPace(step)) : this.quality_.sync()) {
      scene.setQuality?.(this.quality_.settings);
      this.dirty_ = true;
    }
    const flight = this.flight_;
    if (flight) {
      const t = Math.min(1, Math.max(0, (now - flight.start) / 1000 / flight.seconds));
      this.pose_ = flight.at(t);
      if (t >= 1) this.flight_ = null;
    }
    if (this.steer_ && !flight && this.steer_.step(step, this.isCut_())) {
      this.drag_ = [...this.steer_.shown];
      this.dirty_ = true;
      this.blink_(STILL_MS);
      front.moved();
    }
    const goal = this.indoors_() ? 1 : 0;
    const adapting = Math.abs(goal - this.within_) > 0.004;
    this.within_ = adapting ? this.within_ + (goal - this.within_) * Math.min(1, step / 260) : goal;
    // Outside, grass and weather keep moving at half rate; indoors nothing does
    const alive = goal === 0 && now - this.lastDraw_ > 31;
    if (!flight && !this.dirty_ && !alive && !adapting && this.lookAt_ === null) {
      this.inRow_ = 0;

      return;
    }
    this.dirty_ = false;
    this.lastDraw_ = now;
    scene.resize(front.host.clientWidth, front.host.clientHeight);
    scene.draw(this.pose() ?? this.pose_, this.within_, now / 1000);
    this.inRow_++;
    if (flight) front.moved();
    this.look_(scene, front, performance.now());
  }

  private drop_(): void {
    cancelAnimationFrame(this.frame_);
    this.frame_ = 0;
    const scene = this.scene_;
    this.scene_ = null;
    this.pose_ = null;
    this.sight_ = null;
    this.glanced_ = null;
    this.looking_ = null;
    this.flight_ = null;
    scene?.dispose();
  }
}
