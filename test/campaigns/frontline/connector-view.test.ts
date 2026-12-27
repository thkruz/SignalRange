/**
 * The picture Inspect shows of a connector: it never shows more than the words say, it changes nothing in the plant,
 * and without a 3D site the words are the whole answer, as before.
 */

import { CLEAN, type ConnectorCondition, connectorTypeOf, isClean, reportedCondition } from '@app/campaigns/frontline/connector-view/connector-condition';
import { makeConnector } from '@app/campaigns/frontline/connector-view/connector-models';
import { firstPose, showConnectorView } from '@app/campaigns/frontline/connector-view/connector-view';
import { frontlinePlantConfig } from '@app/campaigns/frontline/plant-config';
import { Site3dStage } from '@app/campaigns/frontline/site3d/site3d-stage';
import { EventBus } from '@app/events/event-bus';
import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { actionHistory, type LogLine, runPlantAction } from '@app/physical/ui/plant-actions';
import { FAULT_KINDS, validTargets } from '@app/physical/ui/plant-ui-helpers';
import { hideResultNote } from '@app/physical/ui/result-note';
import { ScenarioManager } from '@app/scenario-manager';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CONNECTORS = [
  'skylink-cable:dish',
  'skylink-cable:router',
  'vsat-feed',
  'vsat-ifl:lnb',
  'vsat-ifl:modem',
  'generator:out',
  'ps:in',
  'ps:ac-out',
  'ps:dc-out',
  'strip:in',
  'strip:router',
  'strip:modem',
  'router:dc',
  'modem:dc',
];
const CONTACT_FAULTS = ['corrosion', 'moisture', 'bent-pin', 'partial-seat', 'unseated', 'loose-nut'] as const;

const start = (seed = 7): PhysicalPlantManager => {
  PhysicalPlantService.destroy();
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(seed);
  ScenarioManager.getInstance().settings = { physicalPlant: frontlinePlantConfig } as never;

  return PhysicalPlantService.getInstance().plant;
};

const inspect = (plant: PhysicalPlantManager, target: string): LogLine =>
  runPlantAction(plant, { kind: 'verb', verb: 'inspect' }, { target, label: target, scope: new Set([target]) }) as LogLine;

/** What a reader takes from the words, written apart from the code under test */
const words = (text: string) => ({
  corrosion: /crust|powder/iu.test(text),
  moisture: /beads? of water|water bead/iu.test(text),
  bentPin: /leans|off-cent/iu.test(text),
  seat: /out of the socket|off the feed horn/iu.test(text) ? 'out' : /thin gap/iu.test(text) ? 'partial' : 'home',
  looseNut: /turn back|stands proud/iu.test(text),
});
const shown = (c: ConnectorCondition) => ({ corrosion: c.corrosion > 0, moisture: c.moisture > 0, bentPin: c.bentPin, seat: c.seat, looseNut: c.looseNut });

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => {
  hideResultNote();
  vi.restoreAllMocks();
  PhysicalPlantService.destroy();
  EventBus.destroy();
});

describe('what the picture may show', () => {
  it('knows every connector of the site', () => {
    const plant = start();
    expect(CONNECTORS.filter((id) => connectorTypeOf(plant, id) === null)).toEqual([]);
    expect(new Set(CONNECTORS.map((id) => connectorTypeOf(plant, id))).size).toBe(6);
  });

  it('matches the words for every fault anywhere in the site, on every connector', () => {
    let faults = 0;
    let pictured = 0;
    for (const { kind } of FAULT_KINDS) {
      for (const target of validTargets(start(), kind)) {
        const plant = start(faults);
        plant.injectFault({ id: 'x', target, kind });
        for (const id of CONNECTORS) {
          const { observation } = inspect(plant, id);
          const condition = reportedCondition(plant, id, observation);
          expect(condition, `${kind} on ${target}, ${id}: ${observation}`).not.toBeNull();
          expect(shown(condition as ConnectorCondition), `${kind} on ${target}, ${id}: ${observation}`).toEqual(words(observation));
          if (!isClean(condition as ConnectorCondition)) pictured++;
        }
        faults++;
      }
    }
    expect(faults).toBeGreaterThan(40);
    expect(pictured).toBeGreaterThan(40);
  });

  it('matches the words for two faults together and for each wording', () => {
    for (let seed = 0; seed < 6; seed++) {
      for (const id of CONNECTORS) {
        for (const a of CONTACT_FAULTS) {
          for (const b of CONTACT_FAULTS) {
            const plant = start(seed);
            plant.injectFault({ id: 'a', target: id, kind: a, severity: 0.8 });
            plant.injectFault({ id: 'b', target: id, kind: b, severity: 0.4 });
            const { observation } = inspect(plant, id);
            expect(shown(reportedCondition(plant, id, observation) as ConnectorCondition), `${a}+${b} on ${id}: ${observation}`).toEqual(words(observation));
          }
        }
      }
    }
  });

  it('stays clean when a fault exists that the words leave out', () => {
    const plant = start();
    const before = inspect(plant, 'skylink-cable:router').observation;
    for (const kind of CONTACT_FAULTS) plant.injectFault({ id: kind, target: 'skylink-cable:router', kind, severity: 1 });
    expect(reportedCondition(plant, 'skylink-cable:router', before)).toEqual(CLEAN);
  });

  it('shows a plug the player pulled as out, with whatever is on its contacts', () => {
    for (const id of CONNECTORS) {
      const plant = start();
      runPlantAction(plant, { kind: 'verb', verb: 'unplug' }, { target: id, label: id, scope: new Set([id]) });
      const clean = inspect(plant, id).observation;
      expect(reportedCondition(plant, id, clean), `${id}: ${clean}`).toEqual({ ...CLEAN, seat: 'out' });
      plant.injectFault({ id: 'x', target: id, kind: 'corrosion', severity: 0.8 });
      expect(reportedCondition(plant, id, inspect(plant, id).observation)).toMatchObject({ seat: 'out', corrosion: 0.8 });
    }
  });

  it('describes a pulled F connector as an F connector, with its one pin', () => {
    const plant = start();
    const pull = { target: 'vsat-ifl:modem', label: 'x', scope: new Set(['vsat-ifl:modem']) };
    runPlantAction(plant, { kind: 'verb', verb: 'unplug' }, pull);
    expect(inspect(plant, 'vsat-ifl:modem').observation).toContain('F connector is off the port');
    plant.injectFault({ id: 'x', target: 'vsat-ifl:modem', kind: 'bent-pin' });
    expect(inspect(plant, 'vsat-ifl:modem').observation).not.toMatch(/others|One pin/u);
  });

  it('scales with severity', () => {
    const amount = (severity: number): number => {
      const plant = start();
      plant.injectFault({ id: 'x', target: 'skylink-cable:router', kind: 'corrosion', severity });

      return (reportedCondition(plant, 'skylink-cable:router', inspect(plant, 'skylink-cable:router').observation) as ConnectorCondition).corrosion;
    };
    expect(amount(0.9)).toBeGreaterThan(amount(0.5));
    expect(amount(0.05)).toBeGreaterThanOrEqual(0.3);
  });

  it('has a model for each type', () => {
    for (const type of ['data-plug', 'coax', 'flange', 'dc-plug', 'mains', 'inlet'] as const) {
      expect(makeConnector(type, { ...CLEAN, bentPin: true, looseNut: true }).size).toBeGreaterThan(0);
    }
  });

  it('opens on the contacts for contact damage and on the joined plug for a bad fit', () => {
    expect(firstPose({ ...CLEAN, corrosion: 0.5, seat: 'partial' })).toBe('faces');
    expect(firstPose({ ...CLEAN, seat: 'partial' })).toBe('found');
    expect(firstPose({ ...CLEAN, looseNut: true })).toBe('found');
  });
});

describe('the view', () => {
  const in3d = (): void => {
    vi.spyOn(Site3dStage.getInstance(), 'isReady').mockReturnValue(true);
  };
  const view = (): HTMLElement | null => document.querySelector('.cv-view');
  const at = { x: 300, y: 300 };

  it('is not shown without a 3D site, nor for anything but Inspect on a connector', () => {
    const plant = start();
    const line = inspect(plant, 'skylink-cable:router');
    expect(showConnectorView(plant, line, at)).toBe(false);
    in3d();
    expect(showConnectorView(plant, { ...line, verb: 'Wiggle' }, at)).toBe(false);
    expect(showConnectorView(plant, inspect(plant, 'router'), at)).toBe(false);
    expect(view()).toBeNull();
  });

  it('carries the words, and costs no time and no log entry', () => {
    const plant = start();
    plant.injectFault({ id: 'x', target: 'skylink-cable:router', kind: 'corrosion' });
    in3d();
    const line = inspect(plant, 'skylink-cable:router');
    const [log, time] = [JSON.stringify(actionHistory(plant)), plant.getTimeSeconds()];
    expect(showConnectorView(plant, line, at)).toBe(true);
    expect(document.querySelector('.pp-note')?.textContent).toContain(line.observation);
    expect(view()?.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain(line.observation);
    expect([JSON.stringify(actionHistory(plant)), plant.getTimeSeconds()]).toEqual([log, time]);
  });

  it('closes on Escape without passing it on, and on a click outside but not on itself', () => {
    const plant = start();
    in3d();
    const line = inspect(plant, 'skylink-cable:router');
    const under = vi.fn();
    document.addEventListener('keydown', under, true);
    const press = (key: string, on: Element = document.body): boolean => on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    showConnectorView(plant, line, at);
    press('Escape');
    expect(view()).toBeNull();
    expect(document.querySelector('.pp-note')?.textContent).toBe('');
    expect(under).not.toHaveBeenCalled();
    press('Escape');
    expect(under).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', under, true);

    showConnectorView(plant, line, at);
    view()
      ?.querySelector('.cv-picture')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 2 }));
    expect(view()).not.toBeNull();
    showConnectorView(plant, line, at);
    expect(document.querySelectorAll('.cv-view')).toHaveLength(1);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(view()).toBeNull();
  });

  it('offers no joined view of a plug that is out', () => {
    const plant = start();
    plant.injectFault({ id: 'x', target: 'skylink-cable:router', kind: 'unseated' });
    in3d();
    showConnectorView(plant, inspect(plant, 'skylink-cable:router'), at);
    expect(view()?.querySelectorAll('[data-pose]')).toHaveLength(0);
  });
});
