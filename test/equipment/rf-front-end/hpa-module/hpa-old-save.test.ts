import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GroundStationConfig } from '../../../../src/assets/ground-station/ground-station-state';
import { vermontGroundStation } from '../../../../src/campaigns/nats/ground-stations';
import type { RFFrontEndCore, RFFrontEndState } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { Rng } from '../../../../src/simulation/rng';
import { FIXED_STEP_MS, SimClock } from '../../../../src/simulation/sim-clock';

const authored = (vermontGroundStation as GroundStationConfig).rfFrontEnds[0] as RFFrontEndState;
const carrier = { ...vermontGroundStation.transmitters[0].modems[0] };
const NO_TRIP = { trip: null, overTripMs: 0, overTripReadings: 0, isLimitingLogged: false };
const WARM = { owedMs: 0, sinceMs: null, isHeating: true, isEnableRequested: false };

let logged: string[];

function build(config: Partial<RFFrontEndState> = {}): RFFrontEndCore {
  document.body.innerHTML = '<div id="fe"></div>';
  const frontEnd = createRFFrontEnd('fe', { ...authored, ...config }, 'standard');
  frontEnd.connectTransmitter({ state: { modems: [carrier] }, isModemInIntermittentDropout: () => false } as never);

  return frontEnd;
}

function step(frontEnd: RFFrontEndCore, steps: number): void {
  for (let i = 0; i < steps; i++) {
    SimClock.step();
    frontEnd.update();
  }
}

/** A save in the form used before the amplifier kept its own trip and warm-up */
function oldSave(hpa: object, hpaProtection: object, hpaWarmup: object, runMs = 1_000_000): RFFrontEndState {
  const save = JSON.parse(JSON.stringify(build().saveState));
  const { lastThermalRunMs, isThermalPrimed, twoToneInputDbm, carrierToIm3Db } = save.deviceMemory.hpa;
  Object.assign(save.hpa, hpa);
  save.hpaProtection = { ...NO_TRIP, ...hpaProtection };
  Object.assign(save.deviceMemory, { runMs, hpa: { lastThermalRunMs, isThermalPrimed, twoToneInputDbm, carrierToIm3Db }, hpaWarmup: { ...WARM, ...hpaWarmup } });

  return save;
}

/** Every way a save gets into a station: over a running front end, or as what it is built from */
const LOADERS: [string, (save: RFFrontEndState) => RFFrontEndCore][] = [
  [
    'synced',
    (save) => {
      const frontEnd = build();
      step(frontEnd, 5);
      frontEnd.sync(save);

      return frontEnd;
    },
  ],
  ['built', (save) => build(save)],
];

beforeEach(() => {
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(3);
  logged = [];
  EventBus.getInstance().on(Events.EQUIPMENT_ACTION, ({ message }) => logged.push(message));
});

afterEach(() => {
  EventBus.destroy();
  document.body.innerHTML = '';
});

describe.each(LOADERS)('a save from before the change, %s', (_name, load) => {
  it('keeps a latched trip with its level and causes', () => {
    const trip = { levelDbm: 63.24, cause: 'level control off, input overdrive' };
    const frontEnd = load(oldSave({ isHpaEnabled: false, isHpaSwitchEnabled: false }, { trip }, {}));
    step(frontEnd, 5);

    expect(frontEnd.hpaModule.tripText).toBe('63.2 dBm. Cause: level control off, input overdrive');
    expect(frontEnd.hpaModule.outputSignals).toEqual([]);
    expect(logged).toEqual([]);
  });

  it('goes on with a warm-up on the clock of the save', () => {
    const warmup = { owedMs: 300_000, sinceMs: 900_000, isHeating: true, isEnableRequested: true };
    const frontEnd = load(oldSave({ isHpaEnabled: false, isHpaSwitchEnabled: false }, {}, warmup));

    expect(frontEnd.saveState.deviceMemory?.runMs).toBeCloseTo(1_000_000, 3);
    expect(frontEnd.hpaModule.warmupRemainingMs).toBeCloseTo(200_000, 3);
    expect(frontEnd.hpaModule.isEnableRequested).toBe(true);
    SimClock.advanceRun(200_000);
    step(frontEnd, 2);
    expect(frontEnd.hpaModule.operatingState).toBe('transmit');
    expect(logged).toEqual(['HPA enabled (warm-up complete)']);
  });

  it('counts the time off of a unit that was off', () => {
    const frontEnd = load(oldSave({ isPowered: false }, {}, { sinceMs: 990_000, isHeating: false }));
    frontEnd.hpaModule.handlePowerToggle(true, () => undefined);

    expect(frontEnd.hpaModule.warmupRemainingMs).toBeCloseTo(15_000, 3);
  });

  it('goes on with the trip timer', () => {
    const over = { overTripMs: 150, overTripReadings: 10 };
    const frontEnd = load(oldSave({ isAlcEnabled: false }, over, {}));
    step(frontEnd, Math.ceil(50 / FIXED_STEP_MS));

    expect(frontEnd.hpaModule.isTripped).toBe(true);
  });

  it('does not log a limiting episode again, and keeps a failed limiter', () => {
    const limiting = load(oldSave({ backOff: 0 }, { isLimitingLogged: true }, {}));
    step(limiting, 5);
    expect(limiting.hpaModule.isLimiting).toBe(true);
    expect(logged).toEqual([]);

    const failed = load(oldSave({ backOff: 0 }, { isLimiterFailed: true }, {}));
    step(failed, 5);
    expect(failed.hpaModule.isLimiting).toBe(false);
    expect(failed.hpaModule.state.outputPower).toBeCloseTo(60, 1);
  });
});

it('the S12 checkpoint file starts with a cold amplifier at Vermont and a warm one in Maine', () => {
  const file = JSON.parse(readFileSync('e2e/fixtures/checkpoints/nats/nats-scenario12@power-up-hpa.json', 'utf8'));
  const [cold, warm] = Object.values(file.state.groundStationStates as { equipment: { rfFrontEnds: RFFrontEndState[] } }[]).map(({ equipment }) => {
    const frontEnd = build();
    frontEnd.sync(equipment.rfFrontEnds[0]);

    return frontEnd;
  });

  expect(cold.device.hpa.warmupRemainingMs).toBe(300_000);
  expect(cold.hpaModule.operatingState).toBe('off');
  expect(warm.hpaModule.operatingState).toBe('transmit');
  expect(warm.saveState.deviceMemory?.runMs).toBeCloseTo(283_483.333, 2);
});
