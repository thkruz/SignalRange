/**
 * Unplug and plug in: together one reseat, real loss while out, no fault of the player's making, and what each
 * other action finds on a plug that is out
 */

import { frontlinePlantConfig } from '@app/campaigns/frontline/plant-config';
import { CLOSEUPS } from '@app/campaigns/frontline/site-hotspots';
import { EventBus } from '@app/events/event-bus';
import { GENERIC_OBS } from '@app/physical/observation-text';
import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import type { PlantFaultKind, PlantVerb } from '@app/physical/physical-plant-types';
import { buildPartMenu, type MenuItem } from '@app/physical/ui/part-menu-model';
import { ScenarioManager } from '@app/scenario-manager';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, describe, expect, it } from 'vitest';

/** Cable end carrying the dish's power and data */
const PLUG = 'skylink-cable:router';
/** Router power plug: a part's supply input */
const POWER = 'router:dc';

const start = (): PhysicalPlantManager => {
  PhysicalPlantService.destroy();
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(7);
  ScenarioManager.getInstance().settings = { physicalPlant: frontlinePlantConfig } as never;

  return PhysicalPlantService.getInstance().plant;
};

const withFault = (kind: PlantFaultKind, target = PLUG): PhysicalPlantManager => {
  const plant = start();
  plant.injectFault({ id: 'x', target, kind });

  return plant;
};

const total = (plant: PhysicalPlantManager, key: 'costSeconds' | 'downtimeSeconds'): number => plant.getLog().reduce((sum, e) => sum + e[key], 0);

afterEach(() => {
  PhysicalPlantService.destroy();
  EventBus.destroy();
});

describe('meter at the plug', () => {
  it.each(['generator:out', 'ps:in', 'ps:ac-out', 'strip:in', 'strip:router', 'strip:modem'])('reads mains at %s', (id) => {
    expect(start().measure('multimeter', id).observation).toContain('230.0 V');
  });

  it('keeps the adapter output at 12 V', () => {
    expect(start().measure('multimeter', 'router:dc').observation).toContain('12.0 V');
  });

  it('shows contact loss and an open circuit at the generator', () => {
    const id = 'generator:out';
    const plant = withFault('partial-seat', id);
    expect(plant.measure('multimeter', id).observation).toContain('213.9 V and 0.0 V');
    plant.unplug(id);
    expect(plant.measure('multimeter', id).observation).toMatch(/^0\.0 V/u);
  });
});

describe('unplug then plug in', () => {
  const cases: Array<[string, PlantFaultKind | null, string]> = [
    ['a healthy data plug', null, PLUG],
    ['a half-seated data plug', 'partial-seat', PLUG],
    ['a healthy power plug', null, POWER],
    ['a half-seated power plug', 'partial-seat', POWER],
  ];

  it.each(cases)('costs and fixes what a reseat does on %s', (_name, kind, target) => {
    const run = (act: (plant: PhysicalPlantManager) => void) => {
      const plant = kind ? withFault(kind, target) : start();
      const from = plant.getTimeSeconds();
      act(plant);
      const last = plant.getLog().at(-1)!;

      return {
        seconds: plant.getTimeSeconds() - from,
        down: total(plant, 'downtimeSeconds'),
        report: plant.getReport(),
        cleared: last.cleared,
        effective: last.effective,
        faults: plant.getFaults(),
        powered: plant.getPartIds().map((id) => plant.isPartPowered(id)),
      };
    };
    const reseat = run((p) => p.reseat(target));
    const pair = run((p) => {
      p.unplug(target);
      p.plugIn(target);
    });
    expect(pair).toEqual(reseat);
    expect(pair.seconds).toBe(60);
  });

  it('cuts the supply downstream while the plug is out and restarts what comes back', () => {
    const plant = start();
    plant.unplug(POWER);
    expect(plant.getConnectorState(POWER)?.seated).toBe('out');
    expect(plant.isPartPowered('skylink-router')).toBe(false);
    plant.spendTime(100);
    plant.plugIn(POWER);
    expect(plant.getConnectorState(POWER)?.seated).toBe('full');
    expect(plant.getState().rebootUntilS['skylink-router']).toBeGreaterThan(plant.getTimeSeconds());
  });

  it('drops the link of the cable and the dish it powers', () => {
    const plant = start();
    plant.unplug(PLUG);
    expect(plant.isLinkDropped('skylink-dish')).toBe(true);
    expect(plant.isPartPowered('skylink-dish')).toBe(false);
    expect(plant.skylinkStatus()).toBe('no-power');
  });

  it('is not a fault of the site, and counts the time out as downtime', () => {
    const plant = start();
    plant.unplug(PLUG);
    expect(plant.getFaults()).toEqual([]);
    plant.spendTime(100);
    expect(plant.getReport().downtimeS).toBe(115);
    plant.plugIn(PLUG);
    expect(plant.getReport().downtimeS).toBeGreaterThan(160);
    expect(plant.getReport().ineffectiveActions).toBe(1);
  });

  it('fixes a plug a fault pulled, in the plug-in time alone', () => {
    const plant = withFault('unseated');
    const from = plant.getTimeSeconds();
    expect(plant.plugIn(PLUG).cleared).toEqual(['x']);
    expect(plant.getTimeSeconds() - from).toBe(45);
    expect(plant.ineffectiveActionCount()).toBe(0);
    expect(plant.getConnectorState(PLUG)?.seated).toBe('full');
  });

  it('refuses what is already so, free and unlogged', () => {
    const plant = start();
    expect(GENERIC_OBS['already-in']).toContain(plant.plugIn(PLUG).observation);
    plant.unplug(PLUG);
    expect(GENERIC_OBS['already-out']).toContain(plant.unplug(PLUG).observation);
    expect(plant.getLog()).toHaveLength(1);
    expect(plant.unplug('skylink-router').costSeconds).toBe(0);
  });

  it('is also ended by a reseat or a swap', () => {
    for (const verb of ['reseat', 'swap'] as const) {
      const plant = start();
      plant.unplug(PLUG);
      plant[verb](PLUG);
      expect(plant.getConnectorState(PLUG)?.seated, verb).toBe('full');
      expect(plant.isPartPowered('skylink-dish') || plant.getState().rebootUntilS['skylink-dish'] > 0, verb).toBe(true);
    }
    const plant = start();
    plant.unplug(PLUG);
    plant.swap('skylink-cable');
    expect(plant.getConnectorState(PLUG)?.seated).toBe('full');
  });

  it('survives a save, loads an older save without it, and is cleared by a reset', () => {
    const plant = start();
    plant.unplug(PLUG);
    const saved = plant.getState();
    const loaded = start();
    loaded.restoreState(saved);
    expect(loaded.getConnectorState(PLUG)?.seated).toBe('out');
    expect(loaded.isPartPowered('skylink-dish')).toBe(false);
    const old = { ...saved };
    delete old.unplugged;
    loaded.restoreState(old);
    expect(loaded.getConnectorState(PLUG)?.seated).toBe('full');
    loaded.restoreState(saved);
    loaded.reset();
    expect(loaded.getConnectorState(PLUG)?.seated).toBe('full');
  });
});

describe('the other actions on a plug that is out', () => {
  const observe: Array<[string, (p: PhysicalPlantManager, id: string) => { observation: string; revealed?: string[] }]> = [
    ['inspect', (p, id) => p.inspect(id)],
    ['feel', (p, id) => p.feel(id)],
    ['wiggle', (p, id) => p.wiggle(id)],
    ['multimeter', (p, id) => p.measure('multimeter', id)],
  ];

  it.each(observe)('%s says what is there and credits nothing on a sound plug the player pulled', (_name, act) => {
    for (const target of [PLUG, POWER]) {
      const plant = start();
      plant.unplug(target);
      const result = act(plant, target);
      expect(result.observation).toMatch(/out|loose|lying free|hangs|0\.0 V/u);
      expect(result.revealed ?? []).toEqual([]);
    }
  });

  it.each(['corrosion', 'moisture', 'bent-pin'] as const)('inspect reports and credits %s as it does with the plug in', (kind) => {
    const inPlace = withFault(kind).inspect(PLUG);
    const plant = withFault(kind);
    plant.unplug(PLUG);
    const out = plant.inspect(PLUG);
    expect(out.revealed).toEqual(['x']);
    expect(out.revealed).toEqual(inPlace.revealed);
    expect(plant.isFactRevealed(PLUG, kind)).toBe(true);
  });

  it('nothing shows how a pulled plug was seated', () => {
    for (const [, act] of observe) {
      const plant = withFault('partial-seat');
      plant.unplug(PLUG);
      expect(act(plant, PLUG).revealed ?? []).toEqual([]);
    }
    const plant = withFault('partial-seat');
    plant.unplug(PLUG);
    expect(plant.measure('cable-tester', PLUG).revealed ?? []).toEqual([]);
  });

  it('the cable tester still reads the contacts', () => {
    const plant = withFault('bent-pin');
    plant.unplug(PLUG);
    expect(plant.measure('cable-tester', PLUG).revealed).toEqual(['x']);
  });

  it('there is no joint to tighten or seal', () => {
    const plant = start();
    const coax = 'vsat-ifl:lnb';
    plant.unplug(coax);
    const at = plant.getTimeSeconds();
    for (const verb of ['tighten', 'seal'] as const) {
      expect(GENERIC_OBS['plug-out']).toContain(plant[verb](coax).observation);
    }
    expect(plant.getTimeSeconds()).toBe(at);
  });
});

describe('the menu of a plug', () => {
  const verbs = (plant: PhysicalPlantManager, target: string): PlantVerb[] => {
    const def = Object.values(CLOSEUPS).find((d) => d.regions.some((r) => r.target === target))!;
    const items: MenuItem[] = buildPartMenu({ plant, def, target, title: 'Plug', where: 'closeup' }).items;
    expect(items.every((i) => !i.confirm || i.id === 'verb:swap')).toBe(true);

    return items.filter((i) => i.id.startsWith('verb:')).map((i) => i.id.slice(5) as PlantVerb);
  };

  it('offers Unplug when it is in and Plug in when it is out', () => {
    const plant = start();
    plant.goOutside();
    const target = 'generator:out';
    expect(verbs(plant, target)).toEqual(expect.arrayContaining(['reseat', 'unplug']));
    expect(verbs(plant, target)).not.toContain('plugIn');
    plant.unplug(target);
    expect(verbs(plant, target)).toContain('plugIn');
    for (const gone of ['unplug', 'reseat', 'wiggle', 'tighten', 'seal']) {
      expect(verbs(plant, target)).not.toContain(gone);
    }
  });
});
