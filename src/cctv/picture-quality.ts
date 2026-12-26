import { AutoQuality } from '@app/graphics/auto-quality';
import { acceptsSlowGraphics, hasBuiltInGraphics } from '@app/graphics/graphics-check';
import type { CctvSite } from './cctv-sites';

/**
 * Steps a slow computer takes down: contact shading off, then half as many pictures, and a smaller picture last, because
 * that is what makes small text on screens and labels unreadable. Only a processor that draws also draws seldom.
 */
const STEPS = [
  { hasContactShading: true, scale: 1.5, fps: 60 },
  { hasContactShading: false, scale: 1, fps: 60 },
  { hasContactShading: false, scale: 1, fps: 30 },
  { hasContactShading: false, scale: 0.6, fps: 30 },
  { hasContactShading: false, scale: 0.6, fps: 8 },
] as const;
/** Between two pictures at 30 a second. Text that can be read is worth a slower pace than usual, down to 17 pictures a second. */
const SLOW_AT_30_MS = 60;
const DRAWN_BY_PROCESSOR = STEPS.length - 1;
const SLOWEST = DRAWN_BY_PROCESSOR - 1;
const MAX_PICTURE = { width: 1920, height: 1080 };

/** How finely station rooms and yards are drawn on this computer */
export class PictureQuality {
  /** Null where a processor draws: that stays at the last step, whatever the setting */
  private readonly auto_: AutoQuality | null;
  private restMs_ = 0;

  constructor() {
    // Contact shading is the costliest pass, so built-in graphics begin without
    this.auto_ = acceptsSlowGraphics() ? null : new AutoQuality('rooms', SLOWEST, () => (hasBuiltInGraphics() ? 1 : 0));
  }

  private get step_(): number {
    return this.auto_?.step ?? DRAWN_BY_PROCESSOR;
  }

  get isBest(): boolean {
    return this.step_ === 0;
  }

  get fps(): number {
    return STEPS[this.step_].fps;
  }

  get hasContactShading(): boolean {
    return STEPS[this.step_].hasContactShading;
  }

  /**
   * See `AutoQuality.watch`. At 30 pictures a second only the pace counts. Built-in graphics then let pictures wait some
   * 100 ms for their turn, small ones too, and still keep the pace: a smaller picture gains nothing (measured on a tablet).
   */
  watch(holdMs: number, cardMs = 0): boolean {
    if (this.fps === 60) return this.auto_?.watch(holdMs, cardMs) ?? false;
    const paceMs = holdMs + this.restMs_;
    this.restMs_ = 0;

    return this.auto_?.watch(paceMs, 0, SLOW_AT_30_MS) ?? false;
  }

  /** A frame without a picture */
  rest(ms: number): void {
    if (this.fps < 60) this.restMs_ += ms;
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
