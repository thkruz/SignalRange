import { AutoQuality, MISSES_60_MS } from '@app/graphics/auto-quality';
import { acceptsSlowGraphics, hasBuiltInGraphics } from '@app/graphics/graphics-check';
import type { Effects } from '@app/graphics/plain-picture';
import type { CctvSite } from './cctv-sites';

/**
 * Steps a slow computer takes down to keep 60 pictures a second. First goes what is only a matter of looks: contact
 * shading, then the glow and the finest edges, then shine and reflections. The size goes last, because a smaller picture makes small text on screens
 * and labels unreadable, and so only where the pace is a good deal worse (`slowMs`). Only a processor draws seldom.
 */
const STEPS = [
  { hasContactShading: true, isPlain: false, scale: 1.5, fps: 60, slowMs: MISSES_60_MS },
  { hasContactShading: false, isPlain: false, scale: 1, fps: 60, slowMs: MISSES_60_MS },
  { hasContactShading: false, isPlain: true, scale: 1, fps: 60, slowMs: MISSES_60_MS },
  { hasContactShading: false, isPlain: true, isSimple: true, scale: 1, fps: 60, slowMs: 24 },
  { hasContactShading: false, isPlain: true, isSimple: true, scale: 0.8, fps: 60, slowMs: 40 },
  { hasContactShading: false, isPlain: true, isSimple: true, scale: 0.6, fps: 60, slowMs: 0 },
  { hasContactShading: false, isPlain: true, isSimple: true, scale: 0.6, fps: 8, slowMs: 0 },
] satisfies readonly (Effects & { scale: number; fps: number; slowMs: number })[];
const DRAWN_BY_PROCESSOR = STEPS.length - 1;
const SLOWEST = DRAWN_BY_PROCESSOR - 1;
const MAX_PICTURE = { width: 1920, height: 1080 };

/** Until the next picture may be drawn. Not quite the full time, so that a screen of 75, 90 or 100 Hz draws at every frame. */
export function shortestWait(fps: number): number {
  return 1000 / fps - 7;
}

/** How finely station rooms and yards are drawn on this computer */
export class PictureQuality {
  /** Null where a processor draws: that stays at the last step, whatever the setting */
  private readonly auto_: AutoQuality | null;

  constructor() {
    // Built-in graphics begin without effects and in simple light, and earn the rest
    this.auto_ = acceptsSlowGraphics()
      ? null
      : new AutoQuality(
          'rooms',
          STEPS.slice(0, SLOWEST).map(({ slowMs }) => slowMs),
          () => (hasBuiltInGraphics() ? STEPS.findIndex(({ isSimple }) => isSimple) : 0)
        );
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

  /** No glow and coarser edges */
  get isPlain(): boolean {
    return STEPS[this.step_].isPlain;
  }

  /** Light without shine and reflections */
  get isSimple(): boolean {
    return !!STEPS[this.step_].isSimple;
  }

  /** `ms` since the last picture where `fps` a second are wanted. Views that draw less often are judged by their own pace. */
  watch(ms: number, fps: number): boolean {
    return this.auto_?.watch((ms * fps) / 60) ?? false;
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
