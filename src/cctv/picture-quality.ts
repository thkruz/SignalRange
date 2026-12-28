import { AutoQuality, type AutoStep, MISSES_60_MS } from '@app/graphics/auto-quality';
import { frameLimit, inPace } from '@app/graphics/frame-limit';
import { acceptsSlowGraphics, hasBuiltInGraphics } from '@app/graphics/graphics-check';
import { type GraphicsSettings, PRESETS, tellGraphics } from '@app/graphics/graphics-settings';
import type { CctvSite } from './cctv-sites';

const MEDIUM: GraphicsSettings = { ...PRESETS.medium, density: 1 };
const LOW: GraphicsSettings = { ...MEDIUM, fullLight: false, extras: false };
/** Fewer than 54 pictures a second. A tenth of the size can hardly be seen, so it goes sooner than an effect would. */
const JUST_MISSES_60_MS = 18.5;

/**
 * What Automatic chooses from to keep 60 pictures a second. First goes what is only a matter of looks: contact shading, then
 * the glow and the finest edges, then shine and reflections. The size goes last, but soon: where the graphics chip is the
 * limit it is what helps. Displays stay readable at 0.6; the last step waits for a clear miss, because the smallest print is lost there.
 */
const STEPS: readonly AutoStep[] = [
  { settings: { ...PRESETS.high, density: 1.5 }, preset: 'high', slowMs: MISSES_60_MS },
  { settings: { ...PRESETS.high, density: 1, contactShading: false }, preset: 'medium', slowMs: MISSES_60_MS },
  { settings: MEDIUM, preset: 'medium', slowMs: MISSES_60_MS },
  { settings: LOW, preset: 'low', slowMs: JUST_MISSES_60_MS },
  { settings: { ...LOW, scale: 0.9 }, preset: 'low', slowMs: JUST_MISSES_60_MS },
  { settings: { ...LOW, scale: 0.7 }, preset: 'potato', slowMs: MISSES_60_MS },
  { settings: { ...LOW, scale: 0.6 }, preset: 'potato', slowMs: 0 },
];
const SMALLEST = STEPS[STEPS.length - 1];
/** A processor draws seldom */
const PROCESSOR_FPS = 8;

/** How finely station rooms and yards are drawn on this computer */
export class PictureQuality {
  /** Null where a processor draws: that stays at the smallest picture, whatever the setting */
  private readonly auto_: AutoQuality | null;

  constructor() {
    // Built-in graphics begin without effects and in simple light, and earn the rest
    this.auto_ = acceptsSlowGraphics() ? null : new AutoQuality('rooms', STEPS, () => (hasBuiltInGraphics() ? STEPS.findIndex(({ settings }) => !settings.fullLight) : 0));
  }

  get settings(): GraphicsSettings {
    return this.auto_?.settings ?? SMALLEST.settings;
  }

  /** So quick that there is time to make things ready before they are wanted */
  get isBest(): boolean {
    return this.settings.contactShading;
  }

  /** Pictures a second; `Infinity` for as many as the screen shows */
  get fps(): number {
    return this.auto_ ? frameLimit() : PROCESSOR_FPS;
  }

  /** `ms` since the last picture where `fps` a second are wanted. Views that draw less often are judged by their own pace. True when the picture has to change. */
  watch(ms: number, fps: number): boolean {
    if (this.auto_) return this.auto_.watch(inPace(ms, fps));
    tellGraphics(SMALLEST);

    return false;
  }

  /** Picture size in real pixels for a screen of this size on the page */
  fit(clientWidth: number, clientHeight: number): { width: number; height: number } {
    const { density, scale: part } = this.settings;
    const ratio = Math.min(window.devicePixelRatio || 1, density);
    const most = density > 2 ? { width: 3840, height: 2160 } : { width: 1920, height: 1080 };
    const shrink = Math.min(1, most.width / (clientWidth * ratio), most.height / (clientHeight * ratio));
    const scale = ratio * shrink * part;

    return { width: Math.max(2, Math.round(clientWidth * scale)), height: Math.max(2, Math.round(clientHeight * scale)) };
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
