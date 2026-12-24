/**
 * The 59.0 dBm station limit and the 59.5 dBm trip over all C1 missions: as authored and with every back-off, converter
 * gain and level control setting the exercises ask for, neither may act or change a figure.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GroundStationConfig } from '../../src/assets/ground-station/ground-station-state';
import { maineGroundStation, maineGroundStationOperational, vermontGroundStation } from '../../src/campaigns/nats/ground-stations';
import { scenario20Data } from '../../src/campaigns/nats/scenario20';
import type { RFFrontEndCore, RFFrontEndState } from '../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../src/equipment/rf-front-end/rf-front-end-factory';
import type { TransmitterModem } from '../../src/equipment/transmitter/transmitter';
import { EventBus } from '../../src/events/event-bus';
import { Events } from '../../src/events/events';
import type { ScenarioData } from '../../src/ScenarioData';
import { Rng } from '../../src/simulation/rng';
import { FIXED_STEP_MS, SimClock } from '../../src/simulation/sim-clock';

const LIMIT_DBM = 59;
const TRIP_DBM = 59.5;
/** Rating of the OMT behind the amplifier, 1 kW */
const OMT_DBM = 60;

const modules = import.meta.glob('../../src/campaigns/nats/scenario*.ts', { eager: true }) as Record<string, Record<string, unknown>>;
const scenarios = Object.values(modules)
  .flatMap((module) => Object.values(module))
  .filter((value): value is ScenarioData => typeof value === 'object' && value !== null && 'settings' in value)
  .sort((a, b) => a.number - b.number);

interface Condition {
  type: string;
  params?: Record<string, unknown>;
}

const isNats = (station: GroundStationConfig) => station.id === 'VT-01' || station.id === 'ME-02';
const starts = scenarios.flatMap((scenario) =>
  ((scenario.settings.groundStations ?? []) as GroundStationConfig[]).filter(isNats).map((station) => ({
    name: `S${scenario.number} ${station.id}`,
    config: station.rfFrontEnds[0] as RFFrontEndState,
    modems: ((station.transmitters?.[0]?.modems ?? []) as TransmitterModem[]).filter((m) => m.ifSignal),
    conditions: (scenario.objectives ?? []).filter((objective) => (objective.groundStation ?? 'VT-01') === station.id).flatMap((objective) => objective.conditions as Condition[]),
  }))
);

let logged: string[];

function restart(): void {
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(1234);
  logged = [];
  EventBus.getInstance().on(Events.EQUIPMENT_ACTION, ({ message }) => logged.push(message));
}

function build(config: RFFrontEndState, modems: Partial<TransmitterModem>[]): RFFrontEndCore {
  restart();
  document.body.innerHTML = '<div id="fe"></div>';
  const frontEnd = createRFFrontEnd('fe', config);
  frontEnd.connectTransmitter({ state: { modems }, isModemInIntermittentDropout: () => false } as never);

  return frontEnd;
}

function step(frontEnd: RFFrontEndCore, steps: number): void {
  for (let i = 0; i < steps; i++) {
    SimClock.step();
    frontEnd.update();
  }
}

const observe = (config: RFFrontEndState, modems: Partial<TransmitterModem>[]) => {
  const frontEnd = build(config, modems);
  step(frontEnd, 60);
  const { hpaModule } = frontEnd;

  return {
    result: { state: structuredClone(hpaModule.state), alarms: frontEnd.getStatusAlarms(1), outputs: hpaModule.outputSignals },
    acted: { isLimiting: hpaModule.isLimiting, isTripped: hpaModule.isTripped, logged },
  };
};

beforeEach(restart);
afterEach(() => {
  EventBus.destroy();
  document.body.innerHTML = '';
});

it('covers all 24 missions, and the trip lies between the limit and the OMT rating', () => {
  expect(new Set(starts.map(({ name }) => name.split(' ')[0])).size).toBe(24);
  expect(LIMIT_DBM).toBeLessThan(TRIP_DBM);
  expect(TRIP_DBM).toBeLessThan(OMT_DBM);
});

it('the base stations of the sandboxes have both', () => {
  for (const station of [vermontGroundStation, maineGroundStation, maineGroundStationOperational]) {
    expect(station.rfFrontEnds[0]).toMatchObject({ hpaOutputLimitDbm: LIMIT_DBM, hpaTripDbm: TRIP_DBM });
  }
});

describe.each(starts)('$name', ({ config, modems, conditions }) => {
  const params = (type: string) => conditions.filter((c) => c.type === type).map((c) => c.params ?? {});
  const variants = [
    config,
    ...[
      {},
      ...params('hpa-back-off-set').flatMap(({ backOff, backOffTolerance }) => [
        { hpa: { backOff } },
        { hpa: { backOff: Math.max(0, (backOff as number) - ((backOffTolerance as number) ?? 0)) } },
      ]),
      ...params('buc-gain-set').map(({ gain, gainTolerance }) => ({ buc: { gain: (gain as number) + ((gainTolerance as number) ?? 0) } })),
    ].map((change: { hpa?: object; buc?: object }) => ({
      ...config,
      buc: { ...config.buc, isPowered: true, isMuted: false, isLoopback: false, ...change.buc },
      hpa: { ...config.hpa, isPowered: true, isHpaEnabled: true, isHpaSwitchEnabled: true, ...change.hpa },
    })),
  ] as RFFrontEndState[];

  it('neither limit nor trip acts or changes anything, as authored, keyed and as graded', () => {
    expect(config).toMatchObject({ hpaOutputLimitDbm: LIMIT_DBM, hpaTripDbm: TRIP_DBM });

    for (const variant of variants) {
      const carriers = variant === config ? modems : modems.slice(0, 1).map((m) => ({ ...m, isTransmitting: true }));
      const now = observe(variant, carriers);

      expect(now.acted).toEqual({ isLimiting: false, isTripped: false, logged: [] });
      expect(now.result).toEqual(observe({ ...variant, hpaOutputLimitDbm: undefined, hpaTripDbm: undefined }, carriers).result);
    }
  });
});

it('S20: ME-02 holds 59 dBm in overdrive for the whole 45 min, through drive and temperature drift', () => {
  const station = (scenario20Data.settings.groundStations as GroundStationConfig[]).find(({ id }) => id === 'ME-02') as GroundStationConfig;
  const modems = structuredClone(station.transmitters?.[0]?.modems ?? []) as TransmitterModem[];
  const frontEnd = build(station.rfFrontEnds[0] as RFFrontEndState, modems);
  const { hpaModule } = frontEnd;
  const drives = modems.map(({ ifSignal }) => ifSignal?.power as number);
  const steps = (45 * 60_000) / FIXED_STEP_MS;
  const seen = { low: Number.POSITIVE_INFINITY, high: Number.NEGATIVE_INFINITY, acted: 0, notOverdriven: 0, imd: new Set<string>() };

  step(frontEnd, 60);
  expect(hpaModule.state.backOff).toBe(1);
  for (let i = 0; i < steps; i++) {
    if (i % 60 === 0) {
      // Modem level +-1 dB over 10 min, outdoor temperature +-10 degrees over 45 min
      modems.forEach((modem, m) => {
        if (modem.ifSignal) modem.ifSignal.power = (drives[m] + Math.sin((2 * Math.PI * i) / 36_000)) as never;
      });
      hpaModule.state.temperature += 10 * Math.cos((2 * Math.PI * i) / steps) * ((2 * Math.PI * 60) / steps);
    }
    step(frontEnd, 1);
    const { outputPower, isOverdriven, imdLevel } = hpaModule.state;
    seen.low = Math.min(seen.low, outputPower);
    seen.high = Math.max(seen.high, outputPower);
    if (hpaModule.isLimiting || hpaModule.isTripped) seen.acted++;
    if (!isOverdriven) seen.notOverdriven++;
    seen.imd.add(imdLevel.toFixed(3));
  }

  expect(seen).toMatchObject({ acted: 0, notOverdriven: 0 });
  expect(seen.imd.size).toBe(1);
  expect(seen.low).toBeCloseTo(LIMIT_DBM, 6);
  expect(seen.high).toBeCloseTo(LIMIT_DBM, 6);
  expect(logged).toEqual([]);
}, 120_000);
