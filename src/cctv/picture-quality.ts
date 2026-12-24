import { acceptsSlowGraphics } from '@app/graphics/graphics-check';
import type { CctvSite } from './cctv-sites';

/** Steps a slow computer takes down: contact shading off, then a smaller picture. Only a processor that draws also draws seldom. */
const STEPS = [
  { hasContactShading: true, scale: 1.5, fps: 60 },
  { hasContactShading: false, scale: 1, fps: 60 },
  { hasContactShading: false, scale: 0.6, fps: 30 },
  { hasContactShading: false, scale: 0.6, fps: 8 },
] as const;
const DRAWN_BY_PROCESSOR = STEPS.length - 1;
const SLOWEST = DRAWN_BY_PROCESSOR - 1;
const SLOW_MS = 45;
/** A screen of 30 Hz counts as quick too */
const QUICK_MS = 36;
/** One long wait is a file that loads or another program, not the drawing */
const LONGEST_MS = 120;
/** Quick for this long: try the better picture again */
const RECOVERS_MS = 10_000;
const LONGEST_RECOVERY_MS = 160_000;
const MAX_PICTURE = { width: 1920, height: 1080 };

/** Watches how fast a computer draws, and asks less of it when it is slow */
export class PictureQuality {
  private slowness_ = 0;
  private quickMs_ = 0;
  private recoversMs_ = RECOVERS_MS;

  /** A processor that draws begins at the last step */
  constructor(private step_: number = acceptsSlowGraphics() ? DRAWN_BY_PROCESSOR : 0) {}

  get isBest(): boolean {
    return this.step_ === 0;
  }

  get fps(): number {
    return STEPS[this.step_].fps;
  }

  get hasContactShading(): boolean {
    return STEPS[this.step_].hasContactShading;
  }

  /** `holdMs` is how long a drawn frame kept the browser. True when the quality has just changed. */
  watch(holdMs: number): boolean {
    if (this.step_ === DRAWN_BY_PROCESSOR) return false;
    this.slowness_ += (Math.min(holdMs, LONGEST_MS) - this.slowness_) * 0.05;
    if (this.slowness_ >= SLOW_MS) return this.step_ < SLOWEST && this.take_(this.step_ + 1);
    this.quickMs_ = this.slowness_ < QUICK_MS ? this.quickMs_ + Math.min(holdMs, LONGEST_MS) : 0;
    if (this.step_ === 0 || this.quickMs_ < this.recoversMs_) return false;
    // Too much for this computer after all? Then the next try waits longer
    this.recoversMs_ = Math.min(this.recoversMs_ * 2, LONGEST_RECOVERY_MS);

    return this.take_(this.step_ - 1);
  }

  private take_(step: number): boolean {
    this.step_ = step;
    this.slowness_ = 0;
    this.quickMs_ = 0;

    return true;
  }

  /** Picture size in real pixels for a screen of this size on the page */
  fit(clientWidth: number, clientHeight: number): { width: number; height: number } {
    const scale = Math.min(window.devicePixelRatio || 1, STEPS[this.step_].scale);
    const shrink = Math.min(1, MAX_PICTURE.width / (clientWidth * scale), MAX_PICTURE.height / (clientHeight * scale));

    return { width: Math.max(2, Math.round(clientWidth * scale * shrink)), height: Math.max(2, Math.round(clientHeight * scale * shrink)) };
  }
}

/** Look before loading some 10 MB: a computer without hardware 3D cannot show it */
export function needHardware3d(): void {
  const probe = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  if (!probe) throw new Error('this browser has no hardware 3D');
  probe.getExtension('WEBGL_lose_context')?.loseContext();
}

/** The rooms are files of their own, which a copy of the game may be without. A server may answer with its start page. */
export async function hasRooms({ rooms }: Pick<CctvSite, 'rooms'>): Promise<boolean> {
  if (!rooms) return false;
  const response = await fetch(`/cctv/${rooms}rooms.json`, { method: 'HEAD' }).catch(() => null);

  return response?.ok === true && /json/u.test(response.headers.get('content-type') ?? '');
}
