import { type GameResolution, resolutionScale } from './display-viewport';
import './color-safe.css';

export type TextSize = 'standard' | 'large' | 'largest';
/** How the mouse looks around in field missions: it turns the head by itself, or drags the picture */
export type LookAround = 'free' | 'drag';
/** How finely 3D places are drawn; `auto` follows the speed of the computer */
export type Quality3d = 'auto' | 'high' | 'low';
export const LOOK_SPEED = { min: 0.4, max: 2, step: 0.1 };
export interface DisplayPrefs {
  textSize: TextSize;
  reducedMotion: boolean;
  resolution: GameResolution;
  quality3d: Quality3d;
  lookAround: LookAround;
  /** 1 is the normal speed of free look */
  lookSpeed: number;
  invertLook: boolean;
  /** `safe`: status colors that deuteranopes and protanopes tell apart, and a shape for each state */
  colorVision: 'standard' | 'safe';
}
const KEY = '__SR_DISPLAY__';

export class DisplayPreferences {
  private prefs_: DisplayPrefs = {
    textSize: 'standard',
    reducedMotion: false,
    resolution: 'native',
    quality3d: 'auto',
    lookAround: 'free',
    lookSpeed: 1,
    invertLook: false,
    colorVision: 'standard',
  };
  private initialized_ = false;
  private readonly resizeHandler_ = (): void => this.applyResolution_();

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      this.prefs_.textSize = saved.textSize === 'large' || saved.textSize === 'largest' ? saved.textSize : 'standard';
      this.prefs_.reducedMotion = saved.reducedMotion === true;
      this.prefs_.resolution = saved.resolution === '1080p' || saved.resolution === '1440p' ? saved.resolution : 'native';
      this.prefs_.quality3d = saved.quality3d === 'high' || saved.quality3d === 'low' ? saved.quality3d : 'auto';
      this.prefs_.lookAround = saved.lookAround === 'drag' ? 'drag' : 'free';
      this.prefs_.lookSpeed = typeof saved.lookSpeed === 'number' && saved.lookSpeed >= LOOK_SPEED.min && saved.lookSpeed <= LOOK_SPEED.max ? saved.lookSpeed : 1;
      this.prefs_.invertLook = saved.invertLook === true;
      this.prefs_.colorVision = saved.colorVision === 'safe' ? 'safe' : 'standard';
    } catch {
      /* Defaults when storage is unavailable. */
    }
  }

  get prefs(): Readonly<DisplayPrefs> {
    return this.prefs_;
  }

  set(update: Partial<DisplayPrefs>): void {
    this.prefs_ = { ...this.prefs_, ...update };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.prefs_));
    } catch {
      /* Session-only. */
    }
    this.apply();
  }

  apply(): void {
    if (!this.initialized_) {
      window.addEventListener('resize', this.resizeHandler_);
      document.addEventListener('fullscreenchange', this.resizeHandler_);
      this.initialized_ = true;
    }
    document.documentElement.dataset.textSize = this.prefs_.textSize;
    document.documentElement.classList.toggle('reduce-motion', this.prefs_.reducedMotion);
    document.documentElement.classList.toggle('color-safe', this.prefs_.colorVision === 'safe');
    this.applyResolution_();
  }

  private applyResolution_(): void {
    const root = document.documentElement;
    const scale = resolutionScale(this.prefs_.resolution, window.innerWidth, window.innerHeight);
    root.style.zoom = scale === 1 ? '' : String(scale);
    // CSS viewport units do not account for CSS zoom. Keep layout dimensions in game pixels.
    root.style.setProperty('--mc-viewport-width', `${window.innerWidth / scale}px`);
    root.style.setProperty('--mc-viewport-height', `${window.innerHeight / scale}px`);
    root.dataset.resolution = this.prefs_.resolution;
    // Keep already-open movable windows reachable after changing resolution or window size.
    document.querySelectorAll<HTMLElement>('.draggable-box').forEach((box) => {
      if (!box.getClientRects().length) return;
      const rect = box.getBoundingClientRect();
      if (rect.left < 0 || rect.right > window.innerWidth || rect.top < 0 || rect.bottom > window.innerHeight) {
        box.style.left = `${Math.max(0, (window.innerWidth / scale - box.offsetWidth) / 2)}px`;
        box.style.top = `${Math.max(0, (window.innerHeight / scale - box.offsetHeight) / 2)}px`;
      }
    });
    window.dispatchEvent(new Event('game-display-change'));
  }

  dispose(): void {
    window.removeEventListener('resize', this.resizeHandler_);
    document.removeEventListener('fullscreenchange', this.resizeHandler_);
    this.initialized_ = false;
  }
}

export const displayPreferences = new DisplayPreferences();
export function prefersReducedMotion(): boolean {
  return displayPreferences.prefs.reducedMotion || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
