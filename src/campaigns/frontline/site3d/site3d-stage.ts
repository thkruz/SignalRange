/**
 * @file site3d-stage - The one 3D view of the Campaign 6 site
 * @description The Site tab and the close-ups share it: whoever is in front holds the picture, and the camera walks from one
 * to the other. When 3D is not available (no graphics hardware, files missing) callers keep the painted views.
 */

import { type Pose, turned, walk } from './camera';
import campLayout from './camp.json';
import { doorWalk, indoors, type OutlinePoints, type Sight } from './overlay';
import postLayout from './post.json';
import type { SiteScene } from './scene';
import { type SiteMode3d, targetKey } from './site3d-map';
import type { SiteState } from './site3d-state';
import './site3d.css';

export interface StageClient {
  /** The picture fills this element */
  host: HTMLElement;
  /** The camera moved or the picture changed size: place the overlay again */
  moved: () => void;
  /** The picture came back after another view was closed */
  returned?: () => void;
}

/** Give up on loading and stay with the paintings after this long */
const LOAD_LIMIT_MS = 45_000;
/** Free the graphics memory this long after the last view closed */
const IDLE_MS = 60_000;
const DRAG_YAW = 0.62;
const DRAG_PITCH = 0.28;
const SLOW_FRAME_MS = 42;
/** After a drag the picture has to be still this long before the outlines are taken again */
const STILL_MS = 100;

const clamp = (v: number, m: number): number => Math.max(-m, Math.min(m, v));

export class Site3dStage {
  private static instance_: Site3dStage | null = null;

  private scene_: SiteScene | null = null;
  private mode_: SiteMode3d | null = null;
  private status_: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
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
  private lookedMs_ = 0;
  private within_ = 0;
  private dirty_ = true;
  private frame_ = 0;
  private lastDraw_ = 0;
  private lastFrame_ = 0;
  private slow_ = 0;
  private retire_: ReturnType<typeof setTimeout> | undefined;
  private readonly observer_: ResizeObserver | null = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.resized_());

  static getInstance(): Site3dStage {
    if (!Site3dStage.instance_) {
      const stage = new Site3dStage();
      Site3dStage.instance_ = stage;
      // For e2e: is the 3D site up, is the camera still with everything clickable, which object (hit) or target (seen) is in front
      // at a place on the picture, and the target of an overlay element (keyOf)
      (window as unknown as { __site3d?: unknown }).__site3d = {
        status: () => stage.status_,
        walking: () => stage.isWalking() || (stage.status_ === 'ready' && stage.lookAt_ !== null && stage.onView_()),
        hit: (x: number, y: number) => stage.hit(x, y),
        seen: (x: number, y: number) => stage.scene_?.seen(x, y) ?? null,
        keyOf: targetKey,
        lookedMs: () => stage.lookedMs_,
      };
    }

    return Site3dStage.instance_;
  }

  /** Whether this browser can try 3D at all (jsdom and old browsers cannot) */
  static supported(): boolean {
    return typeof WebGL2RenderingContext !== 'undefined';
  }

  isReady(mode: SiteMode3d): boolean {
    return this.status_ === 'ready' && this.mode_ === mode;
  }

  isLoading(mode: SiteMode3d): boolean {
    return this.status_ === 'loading' && this.mode_ === mode;
  }

  /** Hear about ready and failed; returns the unsubscribe function */
  onStatus(listener: () => void): () => void {
    this.listeners_.add(listener);

    return () => this.listeners_.delete(listener);
  }

  /** Start loading a site; safe to call again */
  load(mode: SiteMode3d, state: SiteState): void {
    if (!Site3dStage.supported() || (this.mode_ === mode && this.status_ !== 'idle')) {
      return;
    }
    this.drop_();
    this.mode_ = mode;
    this.status_ = 'loading';
    let over = false;
    const finish = (scene: SiteScene | null): void => {
      if (over || this.mode_ !== mode) {
        scene?.dispose();

        return;
      }
      over = true;
      this.scene_ = scene;
      this.blink_();
      this.status_ = scene ? 'ready' : 'failed';
      scene?.canvas.addEventListener('webglcontextlost', () => this.lost_(scene));
      this.tell_();
      this.start_();
    };
    setTimeout(() => finish(null), LOAD_LIMIT_MS);
    import('./scene')
      .then(({ SiteScene }) => SiteScene.create(mode, mode === 'post' ? postLayout : campLayout, state))
      .then(finish)
      .catch((error: unknown) => {
        console.warn('3D site not available, using the painted views:', error);
        finish(null);
      });
  }

  private lost_(scene: SiteScene): void {
    if (this.scene_ !== scene) {
      return;
    }
    scene.canvas.remove();
    this.scene_ = null;
    this.status_ = 'failed';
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
    if (this.clients_.length === 0) {
      this.retire_ = setTimeout(() => {
        this.drop_();
        this.status_ = 'idle';
        this.mode_ = null;
      }, IDLE_MS);
    }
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

  /** Walk to a pose, through the door when that is on the other side of the canvas */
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
      this.flight_ = { start: performance.now(), end: pose, ...walk(from, pose, this.mode_ === 'camp' ? doorWalk(from.from, pose.from) : []) };
    }
    this.start_();
  }

  private indoors_(): boolean {
    return this.mode_ === 'camp' && this.pose_ !== null && indoors(this.pose_.from);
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

  setState(state: SiteState): void {
    const changed = this.scene_?.setState(state) ?? 'none';
    if (changed !== 'none') {
      this.dirty_ = true;
    }
    if (changed === 'things') {
      // The camera did not move: what was clickable stays so until the scene is looked at again
      this.lookAt_ ??= 0;
    }
  }

  highlight(parts: string[]): void {
    this.scene_?.highlight(parts);
    this.dirty_ = true;
  }

  /** Name of the object in front at a place on the picture (for checks) */
  hit(x: number, y: number): string | null {
    return this.scene_?.hit(x, y) ?? null;
  }

  /** Once the camera is still: find what is in front at every pixel, and place the overlay on it */
  private look_(scene: SiteScene, front: StageClient, now: number): void {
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
    // Outside, grass and weather keep moving at half rate; in the tent nothing does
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
      if (this.scene_?.coarser()) this.dirty_ = true;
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

/** Let the player drag to look around. A drag never counts as a click on what is under it. */
export function dragToLook(el: HTMLElement, active: () => boolean): void {
  let last: [number, number] | null = null;
  let moved = 0;
  el.addEventListener('pointerdown', (ev) => {
    last = active() && ev.button === 0 ? [ev.clientX, ev.clientY] : null;
    moved = 0;
  });
  el.addEventListener('pointermove', (ev) => {
    if (!last || ev.buttons === 0) {
      last = null;

      return;
    }
    const [dx, dy] = [ev.clientX - last[0], ev.clientY - last[1]];
    const before = moved;
    moved += Math.hypot(dx, dy);
    if (moved < 6) {
      return;
    }
    if (before < 6) {
      el.setPointerCapture(ev.pointerId);
      el.classList.add('is-dragging');
    }
    last = [ev.clientX, ev.clientY];
    Site3dStage.getInstance().drag(dx / el.clientWidth, dy / el.clientHeight);
  });
  const end = (): void => {
    last = null;
    Site3dStage.getInstance().settle();
    el.classList.remove('is-dragging');
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener(
    'click',
    (ev) => {
      if (moved >= 6) {
        moved = 0;
        ev.stopPropagation();
        ev.preventDefault();
      }
    },
    true
  );
}
