import { CctvMonitor, type CctvReading } from '@app/cctv/cctv-monitor';
import { cctvSiteFor } from '@app/cctv/cctv-sites';
import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const site = cctvSiteFor('VT-01', 0, ANTENNA_CONFIGS.C_BAND_9M_VORTEK)!;

describe('CctvMonitor', () => {
  let reading: CctvReading;
  let monitor: CctvMonitor;
  let frames: FrameRequestCallback[];
  let now = 0;
  const step = (ms: number): void => {
    now += ms;
    for (const f of frames.splice(0)) f(now);
  };
  const text = (selector: string): string => monitor.el.querySelector(selector)?.textContent ?? '';

  beforeEach(() => {
    now = 1000;
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => {
      frames = [];
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 400, height: 225, top: 0, bottom: 225 } as DOMRect);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    reading = { azimuth: 153.2, elevation: 35, polarization: 0, isPowered: true, clockMs: Date.parse('2026-02-10T08:00:00Z'), runMs: 0, events: [], windMps: 0, iceDb: 0 };
    monitor = new CctvMonitor(site, 'VT-01', () => reading);
    document.body.append(monitor.el);
  });

  afterEach(() => {
    monitor.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('says there is no video when the browser has no hardware 3D, and still reads out the pointing', async () => {
    step(16);
    await vi.waitFor(() => expect(text('.cctv-message')).toBe('NO VIDEO'));
    expect(text('.cctv-osd-pointing')).toBe('VT-01  AZ 153.2  EL 35.0  HOLD');
    expect(text('.cctv-osd-clock')).toBe('2026-02-10  08:00:00');
  });

  it('shows a slew while the dish moves, not while it tracks', () => {
    step(16);
    reading = { ...reading, azimuth: 154, runMs: 1000 };
    step(300);
    expect(text('.cctv-osd-pointing')).toContain('SLEWING');
    reading = { ...reading, azimuth: 154.001, runMs: 2000 };
    step(300);
    expect(text('.cctv-osd-pointing')).toContain('HOLD');
  });

  it('prints no angles when the control unit is off', () => {
    reading = { ...reading, isPowered: false };
    step(16);
    expect(text('.cctv-osd-pointing')).toBe('VT-01  NO ACU DATA');
  });

  it('changes camera by button and by number key', () => {
    const cams = [...monitor.el.querySelectorAll<HTMLButtonElement>('[data-cam]')];
    expect(cams).toHaveLength(site.cameras.length);
    cams[1].click();
    expect(cams.map((c) => c.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'false']);
    expect(text('.cctv-osd-camera')).toBe(site.cameras[1].label);
    monitor.el.dispatchEvent(new KeyboardEvent('keydown', { key: '3' }));
    expect(text('.cctv-osd-camera')).toBe(site.cameras[2].label);
  });

  it('offers no way inside, and stays on the camera, when it has no picture', async () => {
    step(16);
    await vi.waitFor(() => expect(text('.cctv-message')).toBe('NO VIDEO'));
    expect(monitor.el.querySelector<HTMLButtonElement>('.cctv-inside')?.hidden).toBe(true);
    await expect(monitor.goInside()).resolves.toBe(false);
    expect(monitor.el.classList.contains('is-inside')).toBe(false);
  });

  it('stops when the console drops its page', () => {
    step(16);
    monitor.el.remove();
    step(16);
    expect(frames).toHaveLength(0);
  });
});
