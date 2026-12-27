import { CctvMonitor } from '@app/cctv/cctv-monitor';
import { type CctvSite, cctvSiteFor } from '@app/cctv/cctv-sites';
import { HubCables } from '@app/cctv/scene/hub-cables';
import { placeLabels } from '@app/cctv/training/part-tour';
import { partViewsFor } from '@app/cctv/training/part-views';
import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { Box3, type Mesh } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nine = { band: 'C', diameter: 9 } as const;
const four = { band: 'Ku', diameter: 4 } as const;
const SITES = (
  [
    ['VT-01', nine],
    ['ME-02', nine],
    ['GW-01', four],
    ['SH-02', four],
  ] as const
).map(([id, dish]) => [id, cctvSiteFor(id, 0, dish as never) as CctvSite] as const);

describe('part views', () => {
  it.each(SITES)('%s has a full, sound set of close-ups', (_, site) => {
    const views = partViewsFor(site);
    expect(views.length).toBeGreaterThanOrEqual(10);
    expect(new Set(views.map(({ id }) => id)).size).toBe(views.length);
    for (const view of views) {
      expect(view.labels.length, view.id).toBeGreaterThan(0);
      expect(view.does.length + view.check.length, view.id).toBeLessThan(420);
      // Whatever is cut away must end before the part itself
      const distance = Math.hypot(...view.from.map((n, i) => n - view.to[i]));
      expect(view.near ?? 0.1, view.id).toBeLessThan(distance);
    }
  });

  it.each(SITES)('%s shows its generator, meter and mast antennas, with every name on the unit it means', (_, site) => {
    const views = partViewsFor(site);
    for (const [id, name] of [
      ['generator', 'generator'],
      ['meter', site.assets === 'vermont/' || site.assets === 'maine/' ? 'utility-meter-us' : 'utility-meter-eu'],
      ['timing', 'gps-antenna'],
      ['cellular', 'lte-antenna'],
    ]) {
      const unit = site.units.find((u) => u.name === name);
      const label = views.find((v) => v.id === id)?.labels[0];
      if (!unit || !label) throw new Error(`${id} is missing`);
      const [x, y, z] = label.at;
      expect(Math.hypot(x - unit.east, z + unit.north), id).toBeLessThan(1.7);
      expect(y - (unit.up ?? 0), id).toBeGreaterThan(-0.3);
      expect(y - (unit.up ?? 0), id).toBeLessThan(3.4);
    }
  });
});

describe('placeLabels', () => {
  const glass = { width: 1600, height: 900 };
  const card = { right: 480, top: 500 };

  it('keeps names off each other, off the card and on the glass', () => {
    const spots = [
      { x: 560, y: 600 },
      { x: 1000, y: 300 },
      { x: 1010, y: 305 },
      { x: 1020, y: 310 },
      { x: 1580, y: 400 },
    ];
    const widths = spots.map(() => 180);
    const boxes = placeLabels(spots, widths, glass, card);
    for (const [i, a] of boxes.entries()) {
      expect(a.x).toBeGreaterThan(0);
      expect(a.x + 180).toBeLessThan(glass.width);
      expect(a.y > card.top && a.x < card.right).toBe(false);
      for (const b of boxes.slice(i + 1)) expect(Math.abs(a.x - b.x) < 180 && Math.abs(a.y - b.y) < 30).toBe(false);
    }
  });
});

describe('HubCables', () => {
  it('keeps its ends on the walls while the other ends turn with the feed', () => {
    const cables = new HubCables(new Map());
    const coax = (): Mesh => cables.object.children[1] as Mesh;
    const end = (at: 'first' | 'last'): number[] => {
      const p = coax().geometry.getAttribute('position');
      const i = at === 'first' ? 0 : p.count - 1;

      return [p.getX(i), p.getY(i)];
    };
    cables.setPolarization(0);
    const [feed, wall] = [end('first'), end('last')];
    expect(feed[0]).toBeCloseTo(0.232, 1);
    cables.setPolarization(90);
    expect(end('last')[0]).toBeCloseTo(wall[0], 1);
    expect(end('first')[1]).toBeCloseTo(4.849 + 0.232, 1);
    expect(new Box3().setFromObject(cables.object).max.x).toBeLessThan(0.7);
  });
});

describe('close-ups on the monitor', () => {
  let monitor: CctvMonitor;
  const name = (): string | null | undefined => monitor.el.querySelector('.part-name')?.textContent;
  const isOpen = (): boolean => !monitor.el.querySelector<HTMLElement>('.part-tour')?.hidden;
  const press = (key: string): boolean => monitor.el.dispatchEvent(new KeyboardEvent('keydown', { key }));

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    monitor = new CctvMonitor(cctvSiteFor('VT-01', 0, ANTENNA_CONFIGS.C_BAND_9M_VORTEK)!, 'VT-01', () => {
      throw new Error('not read without a frame');
    });
    document.body.append(monitor.el);
  });

  afterEach(() => {
    monitor.dispose();
    vi.unstubAllGlobals();
  });

  it('opens fullscreen, steps with the arrow keys and goes back to the camera it came from', () => {
    monitor.selectCamera(1);
    monitor.el.querySelector<HTMLButtonElement>('.cctv-close-ups')?.click();
    expect(isOpen()).toBe(true);
    expect(monitor.el.classList.contains('is-focused')).toBe(true);
    const first = name();
    press('ArrowRight');
    expect(name()).not.toBe(first);
    press('ArrowLeft');
    expect(name()).toBe(first);
    monitor.stepBack();
    expect(isOpen()).toBe(false);
    expect(monitor.el.classList.contains('is-focused')).toBe(false);
    expect([...monitor.el.querySelectorAll('[data-cam]')].map((b) => b.getAttribute('aria-pressed'))[1]).toBe('true');
  });

  it('opens at the part a lesson asks for, and refuses one that is not there', () => {
    expect(monitor.inspect('rotary-joint')).toBe(false);
    expect(isOpen()).toBe(false);
    expect(monitor.inspect('receive-chain')).toBe(true);
    expect(name()).toContain('LNB');
  });

  it('chooses a part from the list', () => {
    monitor.inspect();
    monitor.el.querySelector<HTMLButtonElement>('.part-all')?.click();
    const button = [...monitor.el.querySelectorAll<HTMLButtonElement>('.part-list button')].at(-1);
    button?.click();
    expect(name()).toBe(button?.textContent);
    expect(monitor.el.querySelector<HTMLElement>('.part-list')?.hidden).toBe(true);
  });
});
