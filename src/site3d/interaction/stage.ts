/**
 * @file stage - The one 3D picture that every view of a place shares
 * @description Whoever attached last holds the picture, and the camera walks from one view to the other. It draws only when
 * something changed, and looks at what can be clicked once the camera is still.
 */

import { type Pose, turned, walk } from './camera';
import type { Area } from './pick-areas';
import type { OutlinePoints, Sight } from './placement';
import type { Vec3 } from './projection';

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

/** A scene that can be shown on a stage */
export interface StageScene<State> {
  readonly canvas: HTMLCanvasElement;
  setState(state: State): SceneChange;
  resize(width: number, height: number): void;
  /** `within` goes from 0 to 1 while the eye gets used to being indoors */
  draw(pose: Pose, within: number, seconds: number): void;
  /** Find out what is in front at every pixel of the picture drawn last; `standing` when it is no close look */
  look(standing: boolean): void;
  areas(keys: readonly string[]): ReadonlyMap<string, Area>;
  pointsOf(part: string): readonly Vec3[];
  highlight(keys: readonly string[]): void;
  /** Fewer pixels on a slow machine; false when it cannot go lower */
  coarser?(): boolean;
  dispose(): void;
}

/** Which scenes a stage can show, by site */
export interface StageSites<Site extends string, State, Scene extends StageScene<State>> {
  /** Null when this machine has no real 3D hardware */
  open(site: Site, state: State): Promise<Scene | null>;
  /** The points to walk through between two places, such as a door */
  route?(site: Site, from: Vec3, to: Vec3): Vec3[];
  /** False where the air moves (grass, weather): drawn all the time, at half rate. Everywhere by default. */
  isIndoors?(site: Site, at: Vec3): boolean;
}

/** Give up on loading after this long */
const LOAD_LIMIT_MS = 45_000;
/** Free the graphics memory this long after the last view closed */
const IDLE_MS = 60_000;
const DRAG_YAW = 0.62;
const DRAG_PITCH = 0.28;
const SLOW_FRAME_MS = 42;
/** After a drag the picture has to be still this long before the outlines are taken again */
const STILL_MS = 100;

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
  private slow_ = 0;
  private retire_: ReturnType<typeof setTimeout> | undefined;
  private attempt_ = 0;
  private hasError_ = false;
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
    this.drop_();
    this.site_ = site;
    this.status_ = 'loading';
    this.hasError_ = false;
    const attempt = ++this.attempt_;
    let over = false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const finish = (scene: Scene | null, isError = false): void => {
      if (over || this.attempt_ !== attempt || this.site_ !== site) {
        scene?.dispose();

        return;
      }
      over = true;
      clearTimeout(limit);
      this.hasError_ = isError;
      this.scene_ = scene;
      this.blink_();
      this.status_ = scene ? 'ready' : 'failed';
      scene?.canvas.addEventListener('webglcontextlost', () => this.lost_(scene));
      this.tell_();
      this.seat_();
      // Whoever asked has gone: free the scene as a last detach does
      if (scene && this.clients_.length === 0) this.retireLater_();
    };
    limit = setTimeout(() => finish(null, true), LOAD_LIMIT_MS);
    this.sites_
      .open(site, state)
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
  }

  private tell_(): void {
    for (const listener of [...this.listeners_]) listener();
  }

  /** Take the picture; the last to attach is in front until it detaches */
  attach(client: StageClient): void {
    clearTimeout(this.retire_);
    if (!this.clients_.includes(client)) {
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
    return this.isWalking() || (this.status_ === 'ready' && this.lookAt_ !== null && this.onView_());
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
    this.drag_ = [clamp(this.drag_[0] + (this.pose_.pivot ? -dx : dx) * k, DRAG_YAW), clamp(this.drag_[1] + dy * k * 0.7, DRAG_PITCH)];
    this.dirty_ = true;
    this.blink_(STILL_MS);
    this.front_()?.moved();
  }

  /** The player let go: do not wait to see if the drag goes on */
  settle(): void {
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

  highlight(parts: readonly string[]): void {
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
    if (this.flight_ || this.lookAt_ === null || now < this.lookAt_ || !pose) {
      return;
    }
    this.lookAt_ = null;
    const start = performance.now();
    scene.look(!pose.pivot);
    this.sight_ = { pose, areas: (keys) => scene.areas(keys) };
    front.moved();
    this.lookedMs_ = performance.now() - start;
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
    this.lastFrame_ = now;
    const flight = this.flight_;
    if (flight) {
      const t = Math.min(1, Math.max(0, (now - flight.start) / 1000 / flight.seconds));
      this.pose_ = flight.at(t);
      if (t >= 1) this.flight_ = null;
    }
    const goal = this.indoors_() ? 1 : 0;
    const adapting = Math.abs(goal - this.within_) > 0.004;
    this.within_ = adapting ? this.within_ + (goal - this.within_) * Math.min(1, step / 260) : goal;
    // Outside, grass and weather keep moving at half rate; indoors nothing does
    const alive = goal === 0 && now - this.lastDraw_ > 31;
    if (!flight && !this.dirty_ && !alive && !adapting && this.lookAt_ === null) {
      return;
    }
    this.dirty_ = false;
    this.lastDraw_ = now;
    scene.resize(front.host.clientWidth, front.host.clientHeight);
    scene.draw(this.pose() ?? this.pose_, this.within_, now / 1000);
    if (flight) front.moved();
    this.look_(scene, front, performance.now());
    this.watchSpeed_(step);
  }

  /** Two seconds of slow frames in a row: draw fewer pixels */
  private watchSpeed_(step: number): void {
    this.slow_ = step > SLOW_FRAME_MS && step < 1000 ? this.slow_ + 1 : Math.max(0, this.slow_ - 2);
    if (this.slow_ > 30) {
      this.slow_ = 0;
      if (this.scene_?.coarser?.()) this.dirty_ = true;
    }
  }

  private drop_(): void {
    cancelAnimationFrame(this.frame_);
    this.frame_ = 0;
    const scene = this.scene_;
    this.scene_ = null;
    this.pose_ = null;
    this.sight_ = null;
    this.flight_ = null;
    scene?.dispose();
  }
}
