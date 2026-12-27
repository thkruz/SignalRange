/**
 * The right-click menu of parts, plugs and cables: fault secrecy, the tent rule, the keyboard path, the question
 * before a swap, and that an action from the menu is recorded and credited as from the close-up.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSite3d } from './fake-site3d';

vi.mock('draggabilly', () => ({
  default: class {
    on() {
      return this;
    }
    destroy() {
      return undefined;
    }
    enable() {
      return undefined;
    }
    disable() {
      return undefined;
    }
  },
}));

import { frontlinePlantConfig } from '@app/campaigns/frontline/plant-config';
import { CLOSEUPS, SITE_HOTSPOTS, visibleHotspots } from '@app/campaigns/frontline/site-hotspots';
import { EventBus } from '@app/events/event-bus';
import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { PartCloseupModal } from '@app/physical/ui/part-closeup-modal';
import { buildPartMenu, buildSiteMenu, type MenuItem } from '@app/physical/ui/part-menu-model';
import { actionHistory, runPlantAction } from '@app/physical/ui/plant-actions';
import { FAULT_KINDS, validTargets, verbsFor } from '@app/physical/ui/plant-ui-helpers';
import { ScenarioManager } from '@app/scenario-manager';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { PartMenu } from '@app/site3d/interaction/menu';

const start = (): PhysicalPlantManager => {
  PhysicalPlantService.destroy();
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(7);
  ScenarioManager.getInstance().settings = { physicalPlant: frontlinePlantConfig } as never;

  return PhysicalPlantService.getInstance().plant;
};

beforeEach(() => {
  fakeSite3d();
  document.body.innerHTML = '<div id="root"></div><div id="canvas-content"></div>';
});

afterEach(() => {
  PartMenu.close(false);
  PartCloseupModal.destroy();
  PhysicalPlantService.destroy();
  EventBus.destroy();
  document.body.innerHTML = '';
});

/** Names, order and state of the items; the time and battery beside them are left out */
const shape = (items: MenuItem[]): unknown => items.map((i) => [i.id, i.label, i.disabled ?? false, i.confirm ?? '', i.children ? shape(i.children) : null]);

/** Every menu the site and the close-ups can show */
function everyMenu(plant: PhysicalPlantManager): Record<string, unknown> {
  const has = (id: string): boolean => plant.getTargetTraits(id) != null;
  const menus: Record<string, unknown> = {};
  for (const spot of [...visibleHotspots('inside', has), ...visibleHotspots('outside', has)]) {
    const menu = buildSiteMenu(plant, spot);
    if (menu) menus[spot.id] = shape(menu.model.items);
  }
  for (const def of Object.values(CLOSEUPS)) {
    for (const entry of [...def.regions, ...def.probes, ...def.cables]) {
      if (!has(entry.target)) continue;
      const regionId = 'id' in entry ? entry.id : undefined;
      menus[`${def.id}/${regionId ?? entry.target}`] = shape(buildPartMenu({ plant, def, target: entry.target, title: entry.label, regionId, where: 'closeup' }).items);
    }
  }

  return menus;
}

const siteMenu = (plant: PhysicalPlantManager, id: string) => buildSiteMenu(plant, SITE_HOTSPOTS.find((s) => s.id === id)!)!;
const ids = (items: MenuItem[]): string[] => items.map((i) => i.id);
/** An item wherever it is in the menu */
const deep = (items: MenuItem[], id: string): MenuItem | undefined => items.find((i) => i.id === id) ?? items.map((i) => deep(i.children ?? [], id)).find(Boolean);

/** The faults in plain view, and the action offered only while they are there */
const CLEARS: Record<string, string> = { snow: 'verb:clearSnow', net: 'verb:removeNet' };
const without = (menus: unknown, id: string): unknown =>
  JSON.parse(JSON.stringify(menus), (_, v) => (Array.isArray(v) ? v.filter((item) => !Array.isArray(item) || item[0] !== id) : v));

describe('part menu items', () => {
  it('offer clearing snow or a net only when there is some', () => {
    const plant = start();
    plant.goOutside();
    const [healthy, dish] = [JSON.stringify(everyMenu(plant)), 'skylink-dish'];
    expect(healthy).not.toMatch(/clearSnow|removeNet/u);
    plant.injectFault({ id: 'x', target: dish, kind: 'snow' });
    expect(verbsFor(plant, dish)).toContain('clearSnow');
    expect(verbsFor(plant, dish)).not.toContain('removeNet');
  });

  it('change with a fault only when it has a plug fully out, and then as if the player had pulled it', () => {
    let faults = 0;
    let out = 0;
    for (const outside of [false, true]) {
      let plant = start();
      if (outside) plant.goOutside();
      const healthy = everyMenu(plant);
      expect(Object.keys(healthy).length).toBeGreaterThan(20);
      for (const def of FAULT_KINDS) {
        for (const target of validTargets(plant, def.kind)) {
          plant = start();
          if (outside) plant.goOutside();
          plant.injectFault({ id: 'x', target, kind: def.kind });
          const faulted = everyMenu(plant);
          faults++;
          if (plant.getConnectorState(target)?.seated !== 'out') {
            const clears = CLEARS[def.kind];
            if (clears && outside) expect(JSON.stringify(faulted), `${def.kind} on ${target}`).toContain(`"${clears}"`);
            expect(clears ? without(faulted, clears) : faulted, `${def.kind} on ${target}`).toEqual(healthy);
            continue;
          }
          out++;
          plant = start();
          if (outside) plant.goOutside();
          plant.restoreState({ ...plant.getState(), unplugged: { [target]: 0 } });
          expect(faulted, `${def.kind} on ${target}`).toEqual(everyMenu(plant));
        }
      }
    }
    expect(faults).toBeGreaterThan(60);
    expect(out).toBeGreaterThan(10);
  });

  it('offer no outdoor action inside and no indoor action outside', () => {
    const plant = start();
    expect(ids(siteMenu(plant, 'site-out-generator').model.items)).toEqual(['go:outside']);
    expect(ids(siteMenu(plant, 'site-in-router').model.items)).toContain('verb:inspect');
    plant.goOutside();
    expect(ids(siteMenu(plant, 'site-in-router').model.items)).toEqual(['go:inside']);
    expect(ids(siteMenu(plant, 'site-out-generator').model.items)).toContain('verb:refuel');
  });

  it('list the plugs of a device and the ends of a cable', () => {
    const plant = start();
    const router = siteMenu(plant, 'site-in-router').model.items;
    expect(ids(router)).toEqual(['verb:inspect', 'verb:powerCycle', 'plugs', 'more', 'look']);
    expect(ids(deep(router, 'plugs')!.children!)).toEqual(expect.arrayContaining(['child:router:dc', 'child:skylink-cable:router', 'child:skylink-cable']));
    const plug = deep(router, 'child:skylink-cable:router')!.children!;
    expect(ids(plug)).toEqual(expect.arrayContaining(['verb:wiggle', 'measure:cable-tester']));
    expect(plug.every((i) => i.children || (i.detail && /\d+ (s|min)/u.test(i.detail)))).toBe(true);
    plant.goOutside();
    const cable = siteMenu(plant, 'site-out-skylink-cable').model.items;
    expect(deep(cable, 'child:skylink-cable:dish')).toBeDefined();
    expect(ids(deep(cable, 'child:skylink-cable:router')!.children!)).toEqual(['go:inside']);
  });

  it('open with a short list, and everything the part can do is still in it', () => {
    const plant = start();
    const all = (items: MenuItem[]): number => items.reduce((n, i) => n + (i.children ? all(i.children) : 1), 0);
    for (const outside of [false, true]) {
      if (outside) plant.goOutside();
      for (const spot of visibleHotspots(outside ? 'outside' : 'inside', () => true)) {
        const items = buildSiteMenu(plant, spot)?.model.items ?? [];
        expect(items.length, spot.id).toBeLessThanOrEqual(7);
      }
    }
    expect(all(deep(siteMenu(start(), 'site-in-router').model.items, 'child:router:dc')!.children!)).toBe(7);
  });

  it('give each generator region its verbs in one list', () => {
    const plant = start();
    plant.goOutside();
    expect(ids(siteMenu(plant, 'site-out-generator').model.items)).toEqual(expect.arrayContaining(['verb:inspect', 'verb:refuel', 'verb:powerCycle']));
  });
});

describe('part menu actions', () => {
  it('records and credits the same as the close-up', () => {
    const record = (fromMenu: boolean) => {
      const plant = start();
      if (fromMenu) {
        const { model, scope, viewParts } = siteMenu(plant, 'site-in-router');
        const item = deep(deep(model.items, 'child:skylink-cable:router')!.children!, 'verb:wiggle')!;
        if (item.command?.type !== 'action') throw new Error('no command');
        runPlantAction(plant, item.command.action, { target: item.command.target, label: item.command.label, scope, viewParts });
      } else {
        PartCloseupModal.getInstance().showCloseup('router');
        document.querySelector('[data-sel="cu-router-cable"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.querySelector('[data-verb="wiggle"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
      const result = { history: actionHistory(plant), log: plant.getLog(), t: plant.getTimeSeconds(), router: plant.hasInspected('skylink-router') };
      PartCloseupModal.destroy();

      return result;
    };
    const fromCloseup = record(false);
    expect(fromCloseup.history).toHaveLength(1);
    expect(record(true)).toEqual(fromCloseup);
  });

  it('leaves the view as it found it, and the close-up shows the line', () => {
    const plant = start();
    const { scope, viewParts } = siteMenu(plant, 'site-in-router');
    runPlantAction(plant, { kind: 'verb', verb: 'inspect' }, { target: 'skylink-router', label: 'SkyLink router', scope, viewParts });
    expect(plant.setViewParts(null)).toBeNull();
    PartCloseupModal.getInstance().showCloseup('router');
    expect(document.querySelector('#pcu-latest')!.textContent).toContain('Inspect');
  });
});

describe('part menu in a close-up', () => {
  const open = (sel: string): HTMLElement => {
    PartCloseupModal.getInstance().showCloseup('router');
    const target = document.querySelector<SVGElement>(`[data-sel="${sel}"]`)!;
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));

    return document.querySelector<HTMLElement>('[role="menu"]')!;
  };
  const key = (name: string) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  const item = () => (document.activeElement as HTMLElement).dataset.item;

  it('opens with Shift+F10, moves with arrows, runs with Enter', () => {
    const plant = start();
    expect(open('cu-router-cable')).not.toBeNull();
    expect(item()).toBe('verb:inspect');
    key('ArrowDown');
    expect(item()).toBe('verb:wiggle');
    key('Enter');
    expect(PartMenu.isOpen()).toBe(false);
    expect(actionHistory(plant).at(-1)?.verb).toBe('Wiggle');
    expect((document.activeElement as HTMLElement).dataset.sel).toBe('cu-router-cable');
  });

  it('Escape closes only the menu and returns focus', () => {
    start();
    open('cu-router-cable');
    key('Escape');
    expect(PartMenu.isOpen()).toBe(false);
    expect(PartCloseupModal.getInstance().isOpen()).toBe(true);
    expect((document.activeElement as HTMLElement).dataset.sel).toBe('cu-router-cable');
  });

  it('asks once before a swap', () => {
    const plant = start();
    const menu = open('cu-router');
    const t0 = plant.getTimeSeconds();
    menu.querySelector<HTMLElement>('[data-item="more"]')!.click();
    document.querySelector<HTMLElement>('[role="menu"] [data-item="verb:swap"]')!.click();
    expect(plant.getTimeSeconds()).toBe(t0);
    expect(item()).toBe('cancel');
    document.querySelector<HTMLElement>('[role="menu"] [data-item="verb:swap"]')!.click();
    expect(plant.getTimeSeconds()).toBeGreaterThan(t0);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});
