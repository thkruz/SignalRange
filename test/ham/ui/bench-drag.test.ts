/**
 * C3 bench wiring: drag from a port to a port (live wire, snap, cancel), the click-then-click
 * keyboard path, and layout stability when something is selected.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HamAction, HamStationManager } from '../../../src/ham/ham-station-manager';
import { layoutBench, type PortSpot, portKey } from '../../../src/ham/ui/bench/bench-layout';
import { BenchScene, benchDevices } from '../../../src/ham/ui/bench/bench-scene';
import type { PanelContext } from '../../../src/ham/ui/station-panel';
import { baseConfig, baseConnections, harness } from '../manager/harness';

const scenes: BenchScene[] = [];

class FakePoint {
  constructor(
    public x: number,
    public y: number
  ) {}

  matrixTransform(): FakePoint {
    return this;
  }
}
vi.stubGlobal('DOMPoint', FakePoint);

function setup(unplug: string[] = ['sdr-usb']) {
  // By default the SDR chain with its USB lead unplugged: sdr.usb and laptop.usb1 are free
  const cfg = baseConfig({ connections: baseConnections().filter((c) => !unplug.includes(c.id)) });
  const h = harness(cfg);
  const feedback: string[] = [];
  let scene: BenchScene;
  const ctx: PanelContext = {
    manager: h.m,
    act: (a: HamAction) => {
      const r = h.m.act(a);
      scene.render(h.m);

      return r;
    },
    feedback: (msg) => {
      feedback.push(msg);
    },
    journal: [],
  };
  scene = new BenchScene(ctx, () => undefined);
  scenes.push(scene);
  document.body.append(scene.el);
  scene.render(h.m, true);
  const svg = scene.el.querySelector('svg') as SVGSVGElement;
  // jsdom has no screen matrix: stand in an identity one so client coordinates are scene coordinates
  svg.getScreenCTM = () => ({ inverse: () => ({}) }) as unknown as DOMMatrix;
  const layout = layoutBench(benchDevices(h.m), (id) => h.m.ports(id), h.m.config.connections ?? []);

  return { h, m: h.m as HamStationManager, scene, svg, layout, feedback };
}

const port = (svg: Element, dev: string, p: string) => svg.querySelector(`[data-dev="${dev}"][data-port="${p}"]`) as Element;
const fire = (svg: Element, type: string, x: number, y: number, target: Element = svg) => {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  target.dispatchEvent(e);
};

afterEach(() => {
  for (const s of scenes.splice(0)) s.dispose();
  document.body.replaceChildren();
});

const glowOf = (svg: Element) => svg.querySelector('.bench-mate-glow');
const wireOf = (svg: Element) => svg.querySelector('.bench-drag-wire');

describe('bench drag to plug', () => {
  it('pressing a connector pulls a live wire; a drop on a jack the part plugs straight into plugs nothing and says why', () => {
    const { m, svg, layout, scene } = setup();
    const from = layout.ports.get(portKey('sdr', 'usb')) as PortSpot;
    const dot = svg.querySelector('[data-testid="ham-port-laptop-usb1"] .bench-port-dot') as Element;
    const to = { x: Number(dot.getAttribute('cx')), y: Number(dot.getAttribute('cy')) };
    fire(svg, 'pointerdown', from.x, from.y, port(svg, 'sdr', 'usb'));
    fire(svg, 'pointermove', from.x + 2, from.y); // under the threshold: still a click
    expect(wireOf(svg)).toBeNull();
    fire(svg, 'pointermove', from.x + 30, from.y + 30);
    expect(wireOf(svg)?.getAttribute('d')).toMatch(/^M/u);
    fire(svg, 'pointermove', to.x, to.y);
    expect(svg.querySelector('.bench-drag-plug.is-snapped')).toBeNull();
    fire(svg, 'pointerup', to.x, to.y);
    expect(m.connectionAt('sdr', 'usb')).toBeFalsy();
    expect(wireOf(svg)).toBeNull();
    expect(scene.el.querySelector('[data-testid="ham-bench-live"]')?.textContent).toContain('plugs straight in');
  });

  it('dropping on empty space plugs nothing in and leaves nothing held', () => {
    const { m, svg, layout } = setup();
    const from = layout.ports.get(portKey('sdr', 'usb')) as PortSpot;
    fire(svg, 'pointerdown', from.x, from.y, port(svg, 'sdr', 'usb'));
    fire(svg, 'pointermove', from.x + 20, from.y + 400);
    expect(wireOf(svg)).not.toBeNull();
    fire(svg, 'pointerup', from.x + 20, from.y + 400);
    expect(m.connectionAt('sdr', 'usb')).toBeFalsy();
    expect(wireOf(svg)).toBeNull();
    expect(svg.classList.contains('is-dragging')).toBe(false);
  });

  it('Escape puts the dragged plug down and a later release plugs nothing in', () => {
    const { m, svg, layout } = setup();
    const from = layout.ports.get(portKey('sdr', 'usb')) as PortSpot;
    const to = layout.ports.get(portKey('laptop', 'usb1')) as PortSpot;
    fire(svg, 'pointerdown', from.x, from.y, port(svg, 'sdr', 'usb'));
    fire(svg, 'pointermove', to.x, to.y);
    expect(wireOf(svg)).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(wireOf(svg)).toBeNull();
    expect(svg.classList.contains('is-dragging')).toBe(false);
    fire(svg, 'pointerup', to.x, to.y);
    expect(m.connectionAt('sdr', 'usb')).toBeFalsy();
  });

  it('a dialog that opens over the bench after the press does not lose the drag, and its release ends it', () => {
    const { svg, layout } = setup();
    const cover = document.createElement('div');
    document.body.append(cover);
    const from = layout.ports.get(portKey('sdr', 'usb')) as PortSpot;
    fire(svg, 'pointerdown', from.x, from.y, port(svg, 'sdr', 'usb'));
    fire(cover, 'pointermove', from.x + 20, from.y + 400);
    expect(wireOf(svg)).not.toBeNull();
    fire(cover, 'pointerup', from.x + 20, from.y + 400);
    expect(wireOf(svg)).toBeNull();
    expect(svg.classList.contains('is-dragging')).toBe(false);
  });

  it('a press released on something over the bench is over: a later move with no button drags nothing', () => {
    const { svg, layout } = setup();
    const cover = document.createElement('div');
    document.body.append(cover);
    const from = layout.ports.get(portKey('sdr', 'usb')) as PortSpot;
    fire(svg, 'pointerdown', from.x, from.y, port(svg, 'sdr', 'usb'));
    fire(cover, 'pointerup', from.x, from.y);
    fire(svg, 'pointermove', from.x + 60, from.y + 90);
    expect(wireOf(svg)).toBeNull();
    expect(svg.classList.contains('is-dragging')).toBe(false);
  });

  it('a gesture that starts on a wired port is not a plug drag (the press becomes a drag of the part, so no wire is pulled)', () => {
    const { svg, layout } = setup();
    const from = layout.ports.get(portKey('sdr', 'ant')) as PortSpot;
    fire(svg, 'pointerdown', from.x, from.y, port(svg, 'sdr', 'ant'));
    fire(svg, 'pointermove', from.x + 50, from.y + 50);
    expect(wireOf(svg)).toBeNull();
  });

  it('a free coax end pulled onto a port it fits snaps to it and plugs in on release', () => {
    const { m, svg, layout, scene } = setup(['sdr-usb', 'sdr-adp-coax']);
    expect(m.connectionAt('sdr-coax', 'a')).toBeFalsy();
    const from = layout.ports.get(portKey('sdr-coax', 'a')) as PortSpot;
    const dot = svg.querySelector('[data-testid="ham-port-sdr-adapter-b"] .bench-port-dot') as Element;
    const to = { x: Number(dot.getAttribute('cx')), y: Number(dot.getAttribute('cy')) };
    fire(svg, 'pointerdown', from.x, from.y, port(svg, 'sdr-coax', 'a'));
    fire(svg, 'pointermove', from.x + 30, from.y + 30);
    expect(wireOf(svg)).not.toBeNull();
    expect(svg.querySelector('.bench-drag-plug.is-snapped')).toBeNull();
    fire(svg, 'pointermove', to.x + 2, to.y + 2);
    expect(svg.querySelector('.bench-drag-plug.is-snapped')).not.toBeNull();
    expect(port(svg, 'sdr-adapter', 'b').classList.contains('is-snap')).toBe(true);
    fire(svg, 'pointerup', to.x + 2, to.y + 2);
    expect(m.connectionAt('sdr-coax', 'a')).toBeTruthy();
    expect(m.connectionAt('sdr-adapter', 'b')).toBeTruthy();
    expect(wireOf(svg)).toBeNull();
  });

  it('a free coax end dropped on a port it cannot fit does not snap and connects nothing', () => {
    const { m, svg, layout } = setup(['sdr-usb', 'sdr-adp-coax']);
    const from = layout.ports.get(portKey('sdr-coax', 'a')) as PortSpot;
    const dot = svg.querySelector('[data-testid="ham-port-laptop-usb1"] .bench-port-dot') as Element;
    const to = { x: Number(dot.getAttribute('cx')), y: Number(dot.getAttribute('cy')) };
    fire(svg, 'pointerdown', from.x, from.y, port(svg, 'sdr-coax', 'a'));
    fire(svg, 'pointermove', from.x + 30, from.y + 30);
    fire(svg, 'pointermove', to.x, to.y);
    expect(wireOf(svg)).not.toBeNull();
    expect(svg.querySelector('.bench-drag-plug.is-snapped')).toBeNull();
    expect(port(svg, 'laptop', 'usb1').classList.contains('is-snap')).toBe(false);
    fire(svg, 'pointerup', to.x, to.y);
    expect(m.connectionAt('sdr-coax', 'a')).toBeFalsy();
    expect(m.connectionAt('laptop', 'usb1')).toBeFalsy();
    expect(wireOf(svg)).toBeNull();
  });

  it('dragging the part by its body glows near the jack it mates with and plugs in on release', () => {
    const { m, svg, layout } = setup();
    const own = layout.ports.get(portKey('sdr', 'usb')) as PortSpot;
    const host = layout.ports.get(portKey('laptop', 'usb1')) as PortSpot;
    const body = svg.querySelector('[data-testid="ham-bench-dev-sdr"] .bench-hit') as Element;
    const start = { x: own.x - 20, y: own.y + 30 };
    fire(svg, 'pointerdown', start.x, start.y, body);
    fire(svg, 'pointermove', start.x + 10, start.y);
    const end = { x: start.x + (host.x - own.x) - 10, y: start.y + (host.y - own.y) + 8 };
    fire(svg, 'pointermove', end.x, end.y);
    expect(glowOf(svg)).not.toBeNull();
    fire(svg, 'pointerup', end.x, end.y);
    expect(m.connectionAt('sdr', 'usb')).toBeTruthy();
    expect(glowOf(svg)).toBeNull();
  });
});

describe('bench click-then-click (keyboard path)', () => {
  it('picks up one port and plugs it into the other', () => {
    const { m, svg } = setup();
    port(svg, 'sdr', 'usb').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(svg.classList.contains('is-arming')).toBe(true);
    port(svg, 'laptop', 'usb1').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(m.connectionAt('sdr', 'usb')).toBeTruthy();
  });

  it('Enter on a focused port works like a click, and Escape puts the plug down', () => {
    const { m, svg } = setup();
    port(svg, 'sdr', 'usb').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(svg.classList.contains('is-arming')).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(svg.classList.contains('is-arming')).toBe(false);
    expect(m.connectionAt('sdr', 'usb')).toBeFalsy();
  });
});

describe('bench layout stability', () => {
  const devs = (svg: Element) => [...svg.querySelectorAll('.bench-dev')].map((g) => `${g.getAttribute('data-dev')}|${g.innerHTML.replace(/\s+/gu, ' ')}`);
  const dots = (svg: Element) => [...svg.querySelectorAll('.bench-port-dot')].map((c) => `${c.getAttribute('cx')},${c.getAttribute('cy')}`);

  it('selecting a device or a cable leaves every other item and the viewBox exactly where they were', () => {
    const { svg, scene } = setup();
    const vb = svg.getAttribute('viewBox');
    const before = devs(svg);
    const portsBefore = dots(svg);
    scene.select({ kind: 'device', id: 'laptop' });
    expect(svg.getAttribute('viewBox')).toBe(vb);
    expect(dots(svg)).toEqual(portsBefore);
    const strip = (l: string[]) => l.map((s) => s.replace(' is-selected', '').replace('aria-pressed="true"', 'aria-pressed="false"'));
    expect(strip(devs(svg))).toEqual(strip(before));
    scene.select({ kind: 'conn', id: 'sdr-feed' });
    expect(svg.getAttribute('viewBox')).toBe(vb);
    expect(dots(svg)).toEqual(portsBefore);
    scene.select(null);
    expect(svg.getAttribute('viewBox')).toBe(vb);
  });

  it('the layout is a pure function of the visible devices and the authored cabling', () => {
    const { h } = setup();
    const a = layoutBench(benchDevices(h.m), (id) => h.m.ports(id), h.m.config.connections ?? []);
    const b = layoutBench(benchDevices(h.m), (id) => h.m.ports(id), h.m.config.connections ?? []);
    expect([...a.boxes.values()]).toEqual([...b.boxes.values()]);
    expect(a.bounds).toEqual(b.bounds);
  });
});
