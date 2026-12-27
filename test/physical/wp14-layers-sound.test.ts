/**
 * C6 WP14: faults on the close-ups, evidence callouts, weather and sandbox sound.
 */

import { frontlinePlantConfig } from '@app/campaigns/frontline/plant-config';
import { CLOSEUPS } from '@app/campaigns/frontline/site-hotspots';
import { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import type { PlantEnvironment, PlantFaultKind } from '@app/physical/physical-plant-types';
import { PlantSoundController } from '@app/physical/plant-sound-controller';
import { activeFaults, evidenceCallouts } from '@app/physical/ui/closeup-evidence';
import type { CloseupDef, CloseupId } from '@app/physical/ui/site-types';
import { fnv1a, RngStream } from '@app/simulation/rng';
import { Sfx } from '@app/sound/sfx-enum';
import { describe, expect, it } from 'vitest';

const middle = (): [number, number] => [0.5, 0.5];

function makePlant() {
  let t = 100;
  const env: PlantEnvironment = { windMps: 0, rainMmH: 0, ambientC: 15 };
  const streams = new Map<string, RngStream>();
  const plant = new PhysicalPlantManager(frontlinePlantConfig, {
    now: () => t,
    skip: () => {
      t += 1;
    },
    env: () => ({ ...env }),
    setWeather: (w) => Object.assign(env, w),
    rng: (name) => {
      if (!streams.has(name)) {
        streams.set(name, new RngStream(fnv1a(`wp14:${name}`)));
      }

      return streams.get(name) as RngStream;
    },
  });

  return { plant, env };
}

const def = (id: CloseupId): CloseupDef => CLOSEUPS[id];
const fault = (plant: PhysicalPlantManager, target: string, kind: PlantFaultKind): string => {
  const id = `f-${target}-${kind}`;
  plant.injectFault({ id, target, kind });

  return id;
};
describe('what shows follows fault state', () => {
  it('shows corrosion on the LNB connector only while the fault is present, found or not', () => {
    const { plant } = makePlant();
    expect(activeFaults(plant, def('lnb'))).toHaveLength(0);
    const id = fault(plant, 'vsat-ifl:lnb', 'corrosion');
    expect(activeFaults(plant, def('lnb')).map((a) => a.fault.id)).toContain('lnb-corrosion');
    expect(plant.isFactRevealed('vsat-ifl:lnb', 'corrosion')).toBe(false);
    plant.clearFault(id);
    expect(activeFaults(plant, def('lnb'))).toHaveLength(0);
  });

  it('shows moisture at the router end of the SkyLink cable', () => {
    const { plant } = makePlant();
    fault(plant, 'skylink-cable:router', 'moisture');
    expect(activeFaults(plant, def('router')).map((a) => a.fault.id)).toContain('router-moisture');
  });
});

describe('callouts', () => {
  it('appear only after the matching reveal', () => {
    const { plant } = makePlant();
    fault(plant, 'vsat-ifl:lnb', 'corrosion');
    expect(evidenceCallouts(plant, def('lnb'), false, middle)).toHaveLength(0);
    plant.inspect('vsat-ifl:lnb');
    if (plant.isFactRevealed('vsat-ifl:lnb', 'corrosion')) {
      expect(evidenceCallouts(plant, def('lnb'), false, middle).length).toBeGreaterThan(0);
    }
  });

  it('xray shows every present fact; clean connectors give none', () => {
    const { plant } = makePlant();
    expect(evidenceCallouts(plant, def('lnb'), true, middle)).toHaveLength(0);
    fault(plant, 'vsat-ifl:lnb', 'corrosion');
    expect(evidenceCallouts(plant, def('lnb'), true, middle).length).toBeGreaterThan(0);
  });

  it('a partial seat on the power strip has a callout after the reveal and nothing to see', () => {
    const { plant } = makePlant();
    fault(plant, 'strip:router', 'partial-seat');
    expect(activeFaults(plant, def('power-strip'))).toHaveLength(0);
    expect(evidenceCallouts(plant, def('power-strip'), false, middle)).toHaveLength(0);
    expect(evidenceCallouts(plant, def('power-strip'), true, middle).length).toBeGreaterThan(0);
  });
});

describe('weather', () => {
  it('derives clear, wet and snow', () => {
    const { plant, env } = makePlant();
    expect(plant.getWeather()).toBe('clear');
    env.rainMmH = 2;
    expect(plant.getWeather()).toBe('wet');
    env.snow = true;
    expect(plant.getWeather()).toBe('snow');
  });
});

describe('sound triggers', () => {
  function rig() {
    const { plant } = makePlant();
    const played: Sfx[] = [];
    const stopped: Sfx[] = [];
    const ctl = new PlantSoundController(plant, {
      play: (s: Sfx) => {
        played.push(s);
      },
      stop: (s: Sfx) => {
        stopped.push(s);
      },
    });

    return { plant, ctl, played, stopped };
  }

  it('plays per-verb one-shots', () => {
    const { plant, played } = rig();
    plant.goOutside();
    played.length = 0;
    plant.reseat('vsat-ifl:lnb');
    expect(played).toContain(Sfx.CONNECTOR_SEAT);
    plant.tighten('vsat-ifl:lnb');
    expect(played).toContain(Sfx.FCONNECTOR_TIGHTEN);
    plant.wiggle('vsat-ifl');
    expect(played).toContain(Sfx.CABLE_RUSTLE);
    plant.measure('multimeter', 'vsat-ifl:lnb');
    expect(played).toContain(Sfx.PROBE_BEEP);
    plant.measure('cable-tester', 'vsat-ifl');
    expect(played).toContain(Sfx.CABLE_TESTER_BEEPS);
  });

  it('plays the tent flap going out and coming back', () => {
    const { plant, played } = rig();
    plant.goOutside();
    expect(played).toContain(Sfx.TENT_EXIT);
    plant.returnInside();
    expect(played).toContain(Sfx.TENT_ENTER);
  });

  it('runs the yard bed outside, the tent bed on the Site tab inside, and stops loops on dispose', () => {
    const { plant, ctl, played, stopped } = rig();
    ctl.setSiteTabShown(true);
    expect(played).toContain(Sfx.AMB_TENT);
    plant.goOutside();
    expect(played).toContain(Sfx.AMB_YARD);
    expect(stopped).toContain(Sfx.AMB_TENT);
    ctl.dispose();
    expect(stopped).toContain(Sfx.AMB_YARD);
  });
});
