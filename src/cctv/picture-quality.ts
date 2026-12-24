import { acceptsSlowGraphics } from '@app/graphics/graphics-check';
import type { CctvSite } from './cctv-sites';

/** Steps a slow computer takes down: contact shading off, then a smaller and slower picture */
const STEPS = [
  { hasContactShading: true, scale: 1.5, fps: 30 },
  { hasContactShading: false, scale: 1, fps: 20 },
  { hasContactShading: false, scale: 0.6, fps: 8 },
] as const;
const SLOW_MS = 45;
const MAX_PICTURE = { width: 1920, height: 1080 };

/** Watches how fast a computer draws, and asks less of it when it is slow */
export class PictureQuality {
  private slowness_ = 0;

  /** A processor that draws begins at the last step */
  constructor(private step_ = acceptsSlowGraphics() ? STEPS.length - 1 : 0) {}

  get isBest(): boolean {
    return this.step_ === 0;
  }

  get fps(): number {
    return STEPS[this.step_].fps;
  }

  get hasContactShading(): boolean {
    return STEPS[this.step_].hasContactShading;
  }

  /** `holdMs` is how long a drawn frame kept the browser. True when the quality has just gone down. */
  watch(holdMs: number): boolean {
    this.slowness_ += (Math.min(holdMs, 250) - this.slowness_) * 0.05;
    if (this.slowness_ < SLOW_MS || this.step_ === STEPS.length - 1) return false;
    this.step_++;
    this.slowness_ = 0;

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
