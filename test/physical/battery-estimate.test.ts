/** The battery figure offered before an action agrees with the one logged after it */

import { frontlinePlantConfig } from '@app/campaigns/frontline/plant-config';
import { EventBus } from '@app/events/event-bus';
import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { batteryText, runPlantAction } from '@app/physical/ui/plant-actions';
import { ScenarioManager } from '@app/scenario-manager';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, describe, expect, it } from 'vitest';

const start = (): PhysicalPlantManager => {
  PhysicalPlantService.destroy();
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(7);
  ScenarioManager.getInstance().settings = { physicalPlant: frontlinePlantConfig } as never;

  return PhysicalPlantService.getInstance().plant;
};

const inspect = (plant: PhysicalPlantManager): string =>
  runPlantAction(plant, { kind: 'verb', verb: 'inspect' }, { target: 'skylink-router', label: 'Router', scope: new Set(['skylink-router']) })!.cost;

afterEach(() => {
  PhysicalPlantService.destroy();
  EventBus.destroy();
});

describe('battery estimate', () => {
  it('is the net fall in stored energy, as the log reports it, while the generator charges', () => {
    const plant = start();
    expect(plant.getPowerReadings().chargeW).toBeGreaterThan(0);
    const estimate = batteryText(plant, 20)!;
    const logged = inspect(plant);
    expect(logged).toContain(`${estimate.replace('about ', '').replace(' of battery', '')} of battery used`);
  });

  it('matches with the charger off too', () => {
    const plant = start();
    plant.injectFault({ id: 'x', target: 'generator:out', kind: 'unseated' });
    plant.spendTime(5);
    expect(plant.getPowerReadings().chargeW).toBe(0);
    const estimate = batteryText(plant, 20)!;
    const logged = inspect(plant);
    expect(logged).toContain(`${estimate.replace('about ', '').replace(' of battery', '')} of battery used`);
  });
});
