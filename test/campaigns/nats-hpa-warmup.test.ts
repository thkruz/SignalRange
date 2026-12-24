/** The amplifier warm-up over all 24 missions of the campaign: what is on air as authored, and after a restart. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GroundStationConfig } from '../../src/assets/ground-station/ground-station-state';
import type { RFFrontEndCore, RFFrontEndState } from '../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../src/equipment/rf-front-end/rf-front-end-factory';
import type { TransmitterModem } from '../../src/equipment/transmitter/transmitter';
import { EventBus } from '../../src/events/event-bus';
import type { ScenarioData } from '../../src/ScenarioData';
import { Rng } from '../../src/simulation/rng';
import { FIXED_STEP_MS, SimClock } from '../../src/simulation/sim-clock';

const COLD_S = 300;
const modules = import.meta.glob('../../src/campaigns/nats/scenario*.ts', { eager: true }) as Record<string, Record<string, unknown>>;
const scenarios = Object.values(modules)
  .flatMap((module) => Object.values(module))
  .filter((value): value is ScenarioData => typeof value === 'object' && value !== null && 'settings' in value)
  .sort((a, b) => a.number - b.number);
const stations = scenarios.flatMap((scenario) =>
  ((scenario.settings.groundStations ?? []) as GroundStationConfig[]).map((station) => ({ name: `S${scenario.number} ${station.id}`, scenario, station }))
);

function build(station: GroundStationConfig, warmupS: number | undefined): RFFrontEndCore {
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(1234);
  document.body.innerHTML = '<div id="fe"></div>';
  const frontEnd = createRFFrontEnd('fe', { ...(station.rfFrontEnds[0] as RFFrontEndState), hpaWarmupS: warmupS }, 'standard');
  const modems = (station.transmitters?.[0]?.modems ?? []) as TransmitterModem[];
  frontEnd.connectTransmitter({ state: { modems }, isModemInIntermittentDropout: () => false } as never);

  return frontEnd;
}

function run(frontEnd: RFFrontEndCore, seconds: number): void {
  for (let i = 0; i < Math.round((seconds * 1000) / FIXED_STEP_MS); i++) {
    SimClock.step();
    frontEnd.update();
  }
}

const outcome = ({ hpaModule }: RFFrontEndCore) => ({ hpa: hpaModule.state, carriers: hpaModule.outputSignals.length, alarms: hpaModule.getAlarms() });
const numberOf = (scenario: ScenarioData) => scenario.number;

beforeEach(() => EventBus.destroy());
afterEach(() => {
  EventBus.destroy();
  document.body.innerHTML = '';
});

it('covers all 24 missions, and every station has the 5 minute warm-up', () => {
  expect(scenarios.map(numberOf)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
  for (const { station } of stations) expect(station.rfFrontEnds[0]?.hpaWarmupS).toBe(COLD_S);
});

it('only the restoration mission starts with a cold amplifier', () => {
  const cold = stations.filter(({ station }) => station.rfFrontEnds[0]?.hpa?.isPowered === false).map(({ name }) => name);
  expect(cold).toEqual(['S12 VT-01']);
});

describe.each(stations)('$name', ({ station }) => {
  it('is on air as authored exactly as without a warm-up', () => {
    const plain = build(station, undefined);
    run(plain, 1);
    const expected = structuredClone(outcome(plain));
    const warm = build(station, COLD_S);
    run(warm, 1);
    expect(outcome(warm)).toEqual(expected);
    expect(warm.hpaModule.isWarming).toBe(false);
  });

  it('reaches the same output after a cold restart', () => {
    const restart = (frontEnd: RFFrontEndCore) => {
      const { hpaModule } = frontEnd;
      const { buc } = frontEnd.device;
      // S12 starts with the amplifier in Local at the rack
      hpaModule.handleControlPlaceChange(false);
      buc.state.isPowered = true;
      buc.state.isMuted = false;
      if (hpaModule.state.isPowered) hpaModule.handlePowerToggle(false, () => undefined);
      hpaModule.state.isHpaEnabled = false;
      SimClock.advanceRun(20 * 60_000);
      run(frontEnd, 0.1);
      hpaModule.handlePowerToggle(true, () => undefined);
      hpaModule.handleHpaToggle();
      run(frontEnd, 1);
      const early = hpaModule.outputSignals.length;
      const isEarlyOn = hpaModule.state.isHpaEnabled;
      SimClock.advanceRun(COLD_S * 1000);
      run(frontEnd, 1);

      return { early, isEarlyOn };
    };
    const plain = build(station, undefined);
    restart(plain);
    const expected = { output: plain.hpaModule.state.outputPower, carriers: plain.hpaModule.outputSignals.length };
    const warm = build(station, COLD_S);
    expect(restart(warm)).toEqual({ early: 0, isEarlyOn: false });
    expect(warm.hpaModule.operatingState).toBe('transmit');
    expect(warm.hpaModule.outputSignals).toHaveLength(expected.carriers);
    expect(warm.hpaModule.state.outputPower).toBeCloseTo(expected.output, 1);
  });
});

it('gives the missions that restart the amplifier 5 more minutes', () => {
  const limit = (number: number, id?: string) => {
    const scenario = scenarios.find((s) => s.number === number);

    return id ? scenario?.objectives?.find((o) => o.id === id)?.timeLimitSeconds : scenario?.timeLimitSeconds;
  };
  expect([limit(2), limit(2, 'enable-hpa-output'), limit(12), limit(12, 'execute-handover-return')]).toEqual([2400, 420, 2400, 480]);
});
