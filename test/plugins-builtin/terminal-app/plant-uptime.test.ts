import { frontlineScenario12Data } from '@app/campaigns/frontline/scenario12';
import { EventBus } from '@app/events/event-bus';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { ModemAppModel, plantModemReader } from '@app/plugins-builtin/terminal-app/modem-app-model';
import { plantTerminalReader, TerminalAppModel } from '@app/plugins-builtin/terminal-app/terminal-app-model';
import { plantLinkReader, TerminalLink } from '@app/plugins-builtin/terminal-app/terminal-link';
import { SKYLINK_SKIN } from '@app/plugins-builtin/terminal-app/terminal-skin';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bootScenario, tick } from '../../campaigns/frontline-completion-support';

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: {
    hasInstance: () => true,
    getInstance: () => ({ objectivesManager: { getObjectiveState: () => undefined } }),
    destroy: () => undefined,
  },
}));

beforeEach(() => {
  SimClock.reset();
  Rng.setSeed(4);
});

afterEach(() => {
  PhysicalPlantService.destroy();
  EventBus.destroy();
});

function openModem(svc: PhysicalPlantService) {
  const model = new ModemAppModel({ plant: plantModemReader(svc.plant) });
  model.update();
  return model;
}

function openDish(svc: PhysicalPlantService) {
  const model = new TerminalAppModel({
    plant: plantTerminalReader(svc.plant),
    skin: SKYLINK_SKIN,
    link: new TerminalLink(plantLinkReader(svc.plant)),
    warmStart: true,
  });
  model.update();
  return model;
}

it('counts the time before either page was first opened', () => {
  const svc = bootScenario(frontlineScenario12Data);
  tick(420);
  expect(openModem(svc).view().data?.uptimeS).toBeGreaterThanOrEqual(420);
  expect(openDish(svc).view().data?.uptimeS).toBe((SKYLINK_SKIN.warmStartS ?? 0) + 420);
});

it.each(['cycle', 'cut'])('uses the last power recovery before opening and across reload (%s)', (kind) => {
  const svc = bootScenario(frontlineScenario12Data);
  tick(300);
  const alreadyOpen = openModem(svc);
  if (kind === 'cycle') {
    svc.plant.powerCycle('vsat-modem');
  } else {
    svc.plant.unplug('modem:dc');
    tick(50);
    svc.plant.plugIn('modem:dc');
  }
  tick(120);
  const expected = svc.plant.getTimeSeconds() - svc.plant.getState().rebootUntilS['vsat-modem'];
  expect(expected).toBeGreaterThan(0);
  alreadyOpen.update();
  expect(alreadyOpen.view().data?.uptimeS).toBe(expected);
  const model = openModem(svc);
  expect(model.view().data?.uptimeS).toBe(expected);
  const state = JSON.parse(JSON.stringify(svc.getState()));
  PhysicalPlantService.destroy();
  const restored = bootScenario(frontlineScenario12Data);
  restored.restoreState(state);
  tick(15);
  expect(openModem(restored).view().data?.uptimeS).toBe(expected + 15);
});

it('does not give a recently restarted dish an hour of uptime', () => {
  const svc = bootScenario(frontlineScenario12Data);
  tick(120);
  svc.plant.powerCycle('skylink-dish');
  tick(400);
  const expected = svc.plant.getTimeSeconds() - svc.plant.getState().rebootUntilS['skylink-dish'];
  expect(openDish(svc).view().data?.uptimeS).toBe(expected);
});
