/**
 * The Vermont RF chain against the exercises and the rack equipment (phase 59, the acceptance table of the VT-01 RF
 * review). Every figure comes from the scenario definitions and a run of the simulated front end; only the ratings of
 * the rack equipment are stated here.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GroundStationConfig } from '../../src/assets/ground-station/ground-station-state';
import { vermontGroundStation } from '../../src/campaigns/nats/ground-stations';
import { scenario6Data } from '../../src/campaigns/nats/scenario6';
import { scenario8Data } from '../../src/campaigns/nats/scenario8';
import { scenario10Data } from '../../src/campaigns/nats/scenario10';
import type { RFFrontEndCore, RFFrontEndState } from '../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../src/equipment/rf-front-end/rf-front-end-factory';
import type { TransmitterModem } from '../../src/equipment/transmitter/transmitter';
import { EventBus } from '../../src/events/event-bus';
import type { ScenarioData } from '../../src/ScenarioData';
import { Rng } from '../../src/simulation/rng';
import { FIXED_STEP_MS, SimClock } from '../../src/simulation/sim-clock';
import type { dB, dBm, IfSignal } from '../../src/types';

/** Rack converter, amplifier input and standby load ratings (phase 59 plan, choices 1, 3 and 14), MHz, dBm and W */
const CONVERTER = { ifMHz: [950, 1750], rfMHz: [5850, 6425], loMHz: [7000, 7100, 7500], p1dbDbm: 28 };
const HPA_INPUT_LIMIT_DBM = 15;
const PAD_DB = 20;
/** T22CI data sheet: least gain, attenuator range, guaranteed continuous output */
const HPA_DATA_SHEET = { gainDb: 70, attenuatorDb: 30, ratedDbm: 63 };
/** Converter output at saturation, whatever its gain and the number of carriers */
const CONVERTER_PSAT_DBM = 30.16;
const LNB_GAINS_DB = [60, 65];
const OLD_LOAD_W = 500;
const LOAD_W = 2700;

const scenarioModules = import.meta.glob('../../src/campaigns/nats/scenario*.ts', { eager: true }) as Record<string, Record<string, unknown>>;
const scenarios = Object.values(scenarioModules)
  .flatMap((module) => Object.values(module))
  .filter((value): value is ScenarioData => typeof value === 'object' && value !== null && 'settings' in value)
  .sort((a, b) => a.number - b.number);

const stationsOf = (scenario: ScenarioData) => (scenario.settings.groundStations ?? []) as GroundStationConfig[];
const vermont = (scenario: ScenarioData): GroundStationConfig => {
  const station = stationsOf(scenario).find(({ id }) => id === 'VT-01');
  if (!station) throw new Error(`${scenario.id} has no VT-01`);
  return station;
};
const modemsOf = (station: GroundStationConfig) => (station.transmitters?.[0]?.modems ?? []) as TransmitterModem[];

interface Condition {
  type: string;
  params?: Record<string, unknown>;
}
const conditionsOf = (scenario: ScenarioData, type: string) =>
  (scenario.objectives ?? []).flatMap((objective) =>
    (objective.conditions as Condition[]).filter((c) => c.type === type).map((c) => ({ id: objective.id, station: objective.groundStation, params: c.params ?? {} }))
  );

function frontEndOf(config: Partial<RFFrontEndState>, modems: Partial<TransmitterModem>[] = []): RFFrontEndCore {
  document.body.innerHTML = '<div id="vt-fe"></div>';
  const frontEnd = createRFFrontEnd('vt-fe', config, 'standard');
  frontEnd.connectTransmitter({ state: { modems }, isModemInIntermittentDropout: () => false } as never);
  return frontEnd;
}

function run(frontEnd: RFFrontEndCore, seconds = 0.1): RFFrontEndCore {
  for (let i = 0; i < Math.round((seconds * 1000) / FIXED_STEP_MS); i++) {
    SimClock.step();
    frontEnd.update();
  }
  return frontEnd;
}

/** The bare amplifier: no station limit, no high power trip */
function unprotected(config: RFFrontEndState): RFFrontEndState {
  return { ...config, hpaOutputLimitDbm: undefined, hpaTripDbm: undefined };
}

/** The front end the exercises were written on: a 60 dB amplifier with a 40 dB attenuator straight on the converter */
function withoutPad(config: RFFrontEndState): RFFrontEndState {
  const { smallSignalGain: _gain, ratedInputDbm: _rated, attenuatorRangeDb: _range, ...hpa } = config.hpa;
  return { ...unprotected(config), cables: {}, hpaInputLimitDbm: undefined, hpa } as RFFrontEndState;
}

/** What the operator and the exercise conditions see of the amplifier, apart from its input level, gain and attenuator */
function outcome(hpa: RFFrontEndCore['hpaModule']) {
  const { state } = hpa;
  const round = (value: number | null | undefined) => (value === null || value === undefined ? null : Math.round(value * 1e6) / 1e6);
  return {
    output: round(state.outputPower),
    backOff: state.backOff,
    outputBackoff: round(state.outputBackoffDb),
    im3: round(state.imdLevel),
    temperature: round(state.temperature),
    isOverdriven: state.isOverdriven,
    isAlcAtLimit: state.isAlcAtLimit,
    alarms: hpa.getAlarms(),
  };
}

/** The authored station with changes made before it is built */
function chain(scenario: ScenarioData, changes: Partial<Record<'buc' | 'hpa' | 'lnb', object>> = {}, modem: Partial<TransmitterModem> = {}): RFFrontEndCore {
  const station = vermont(scenario);
  const authored = station.rfFrontEnds[0] as RFFrontEndState;
  const config = {
    ...authored,
    buc: { ...authored.buc, ...changes.buc },
    hpa: { ...authored.hpa, ...changes.hpa },
    lnb: { ...authored.lnb, ...changes.lnb },
  };
  return run(
    frontEndOf(
      config,
      modemsOf(station).map((m) => ({ ...m, ...modem }))
    )
  );
}

const withIf = (scenario: ScenarioData, frequency: number, bandwidth?: number): Partial<TransmitterModem> => {
  const { ifSignal } = modemsOf(vermont(scenario))[0];
  return { ifSignal: { ...ifSignal, frequency, bandwidth: bandwidth ?? ifSignal.bandwidth } as IfSignal };
};
const mhz = (hz: number) => hz / 1e6;
const watts = (dbm: number) => 10 ** ((dbm - 30) / 10);

/** Whether the whole occupied band lies in the range */
const fits = (centerMHz: number, bandwidthMHz: number, [low, high]: number[]) => centerMHz - bandwidthMHz / 2 >= low && centerMHz + bandwidthMHz / 2 <= high;

beforeEach(() => {
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(1234);
});

afterEach(() => {
  EventBus.destroy();
  document.body.innerHTML = '';
});

describe('uplink frequency plans', () => {
  it('VT-01 default: 7000 - 1057 = 5943 MHz, all 36 MHz inside the filters and the equipment', () => {
    const [frontEnd] = vermontGroundStation.rfFrontEnds as RFFrontEndState[];
    const modem = modemsOf(vermontGroundStation)[0];
    const chainRun = run(frontEndOf(frontEnd, [modem]));
    const [carrier] = chainRun.hpaModule.outputSignals;

    expect(frontEnd.buc.loFrequency).toBe(7000);
    expect(mhz(modem.ifSignal.frequency)).toBe(1057);
    expect(mhz(carrier.frequency)).toBeCloseTo(5943, 3);
    expect(mhz(carrier.bandwidth)).toBe(36);
    expect(fits(1057, 36, CONVERTER.ifMHz)).toBe(true);
    expect(fits(5943, 36, CONVERTER.rfMHz)).toBe(true);
    expect(fits(5943, 36, [mhz(frontEnd.buc.filterLowHz), mhz(frontEnd.buc.filterHighHz)])).toBe(true);
    expect(chainRun.filterModule.state.bandwidth).toBeGreaterThanOrEqual(36);
  });

  it('S6 starts mistuned; its taught IF gives 7500 - 1447 = 6053 MHz', () => {
    const [target] = conditionsOf(scenario6Data, 'tx-modem-frequency-set');
    const on = { buc: { isMuted: false }, hpa: { isHpaEnabled: true } };
    const start = chain(scenario6Data, on);
    const taught = chain(scenario6Data, on, withIf(scenario6Data, target.params.frequency as number));

    expect(target.params.frequency).toBe(1447e6);
    expect(mhz(start.hpaModule.outputSignals[0].frequency)).toBeCloseTo(6450, 3);
    expect(mhz(taught.hpaModule.outputSignals[0].frequency)).toBeCloseTo(6053, 3);
  });

  it('S10 starts live at 7500 - 1447 = 6053 MHz with 24 MHz', () => {
    const [carrier] = chain(scenario10Data).hpaModule.outputSignals;

    expect(mhz(carrier.frequency)).toBeCloseTo(6053, 3);
    expect(mhz(carrier.bandwidth)).toBe(24);
  });

  it('S8 starts live at 7100 - 1047 = 6053 MHz', () => {
    expect(mhz(chain(scenario8Data).hpaModule.outputSignals[0].frequency)).toBeCloseTo(6053, 3);
  });
});

describe('S8 test loop', () => {
  /** The station as the loopback step wants it, with modem 2 on the IF its objective asks for */
  const loopChain = (gainDb?: number) => {
    const [gain] = conditionsOf(scenario8Data, 'buc-gain-set');
    const [frequency] = conditionsOf(scenario8Data, 'tx-modem-frequency-set');
    return chain(
      scenario8Data,
      {
        buc: { isLoopback: true, gain: gainDb ?? gain.params.gain },
        hpa: { isHpaEnabled: false, isHpaSwitchEnabled: false },
        lnb: { hasRefLockFault: false, isExtRefLocked: true },
      },
      { ...withIf(scenario8Data, frequency.params.frequency as number), modem_number: 2 }
    );
  };

  it('6053 - 2225 = 3828 MHz reaches the LNB and 5250 - 3828 = 1422 MHz the receive modem, with the HPA disabled', () => {
    const frontEnd = loopChain();
    const [atLna] = frontEnd.lnbModule.postLNASignals;
    const [atModem] = frontEnd.filterModule.outputSignals;
    const receiver = vermont(scenario8Data).receivers[0].modems?.[0];

    expect(frontEnd.hpaModule.outputSignals).toEqual([]);
    expect(mhz(atLna.frequency)).toBeCloseTo(3828, 3);
    expect(mhz(atModem.frequency)).toBeCloseTo(1422, 3);
    expect(receiver?.frequency).toBe(1422);
  });

  it('at the 15 dB of the exercise the LNB takes it; at the operating 23 dB it raises the overload alarm', () => {
    const overload = (frontEnd: RFFrontEndCore) => frontEnd.lnbModule.getAlarms().some((alarm) => /overload/iu.test(alarm));

    expect(overload(loopChain())).toBe(false);
    expect(overload(loopChain(vermontGroundStation.rfFrontEnds[0].buc?.gain))).toBe(true);
  });

  // The loop puts the converter output less 66 dB on the LNB. Input P1dB is -49 dBm at 60 dB gain, -54 dBm at 65 dB
  it.each([
    [60, 15, 0.02, false],
    [60, 23, 0.68, true],
    [65, 15, 0.19, false],
    [65, 23, 3.35, true],
  ])('LNB at %i dB, converter at %i dB: %f dB compression', (lnbGain, bucGain, compressionDb, isOverloaded) => {
    const { lnbModule } = chain(
      scenario8Data,
      { buc: { isLoopback: true, gain: bucGain }, hpa: { isHpaEnabled: false }, lnb: { gain: lnbGain, hasRefLockFault: false, isExtRefLocked: true } },
      { modem_number: 2 }
    );

    expect(lnbModule.compressionDb).toBeCloseTo(compressionDb, 1);
    expect(lnbModule.getAlarms().some((alarm) => /overload/iu.test(alarm))).toBe(isOverloaded);
  });

  it('is gone when loopback is switched off', () => {
    const frontEnd = loopChain();
    frontEnd.bucModule.handleLoopbackToggle(false);
    run(frontEnd);

    expect(frontEnd.lnbModule.postLNASignals).toEqual([]);
    expect(frontEnd.filterModule.outputSignals).toEqual([]);
  });
});

describe('faults and mute on the one simulated chain', () => {
  const live = () => chain(scenario10Data);

  it('muting the converter or stopping the modem takes the carrier off the air', () => {
    const muted = live();
    expect(muted.hpaModule.state.outputPower).toBeCloseTo(50, 1);
    muted.bucModule.handleMuteToggle(true);
    run(muted);
    expect(muted.bucModule.state.outputPower).toBeLessThan(-100);
    // The ALC runs into its end stop: residual carrier 170 dB down, not zero
    expect(muted.hpaModule.state.outputPower).toBeLessThan(-90);

    const stopped = chain(scenario10Data, {}, { isTransmitting: false });
    expect(stopped.hpaModule.outputSignals).toEqual([]);
  });

  it('S8: a faulted modem 1 sends nothing; modem 2 carries the uplink once it is set and keyed', () => {
    const station = vermont(scenario8Data);
    const [one] = modemsOf(station);
    const [target] = conditionsOf(scenario8Data, 'tx-modem-frequency-set');
    const two = { ...one, ...withIf(scenario8Data, target.params.frequency as number), modem_number: 2 };
    const carriers = (isSecondKeyed: boolean) =>
      run(
        frontEndOf(station.rfFrontEnds[0] as RFFrontEndState, [
          { ...one, isFaulted: true },
          { ...two, isTransmitting: isSecondKeyed },
        ])
      ).hpaModule.outputSignals;

    expect(target.params.modemNumber ?? 2).toBe(2);
    expect(carriers(false)).toEqual([]);
    expect(carriers(true).map((c) => mhz(c.frequency))).toEqual([6053]);
  });

  it('LNB power off removes the receive IF and leaves transmit alone', () => {
    const frontEnd = live();
    frontEnd.bucModule.handleLoopbackToggle(true);
    run(frontEnd);
    expect(frontEnd.lnbModule.ifSignals).toHaveLength(1);

    frontEnd.lnbModule.handlePowerToggle(false);
    run(frontEnd);
    expect(frontEnd.lnbModule.ifSignals).toEqual([]);
    expect(frontEnd.bucModule.state.isPowered).toBe(true);
  });

  it('an LNB reference fault unlocks the LNB only; losing the GPSDO unlocks LNB and converter', () => {
    const lnbOnly = chain(scenario8Data);
    expect(lnbOnly.lnbModule.state.isExtRefLocked).toBe(false);
    expect(lnbOnly.bucModule.state.isExtRefLocked).toBe(true);

    const both = live();
    both.gpsdoModule.state.isPowered = false;
    run(both);
    expect(both.lnbModule.state.isExtRefLocked).toBe(false);
    expect(both.bucModule.state.isExtRefLocked).toBe(false);
  });
});

describe('HPA drive envelope', () => {
  const station = vermontGroundStation.rfFrontEnds[0] as RFFrontEndState;
  // What the amplifier itself does. The limit and the trip have their own tests.
  const base = unprotected(station);
  const modem = modemsOf(vermontGroundStation)[0];
  const second = { ...modem, modem_number: 2, ifSignal: { ...modem.ifSignal, signalId: 'second', frequency: (modem.ifSignal.frequency + 50e6) as never } };
  const at = (config: RFFrontEndState, buc: object, hpa: object, modems = [modem]) =>
    run(frontEndOf({ ...config, buc: { ...config.buc, ...buc }, hpa: { ...config.hpa, ...hpa } }, modems)).hpaModule;
  const padLost = { ...base, cables: {} } as RFFrontEndState;

  it('+16 dBm from the converter is -4 dBm at J1; 64 dB at P1dB is 44 dB net of the pad', () => {
    const { state } = at(base, {}, { backOff: 0 });

    expect(base.cables?.bucToHpa).toBe(PAD_DB);
    expect(base.hpaInputLimitDbm).toBe(HPA_INPUT_LIMIT_DBM);
    expect(state.inputPower).toBeCloseTo(-4, 1);
    expect(state.outputPower).toBeCloseTo(60, 1);
    expect(state.gain - PAD_DB).toBeCloseTo(44, 1);
  });

  it('gain and attenuator are those of the data sheet, and the four output levels are apart', () => {
    const amplifier = at(base, {}, {});

    expect(base.hpa.smallSignalGain).toBe(HPA_DATA_SHEET.gainDb);
    expect(amplifier.attenuatorRangeDb).toBe(HPA_DATA_SHEET.attenuatorDb);
    expect(base.hpaRatedOutputDbm).toBe(HPA_DATA_SHEET.ratedDbm);
    expect(amplifier.p1db).toBe(60);
    expect(amplifier.psatDbm).toBeCloseTo(64.1, 1);
    expect([station.hpaOutputLimitDbm, station.hpaTripDbm]).toEqual([59, 59.5]);
  });

  it('J1 stays under its limit, and level control gives the outputs the exercises were written on until its gain runs out', () => {
    let highestDbm = Number.NEGATIVE_INFINITY;
    let short = 0;

    for (const modems of [[modem], [modem, second]]) {
      for (const gain of [0, 15, 23, 33, 50, 70]) {
        for (const backOff of [0, 1, 8, 10, 30]) {
          const now = at(base, { gain }, { backOff }, modems);
          const before = at(withoutPad(base), { gain }, { backOff }, modems);

          highestDbm = Math.max(highestDbm, now.state.inputPower ?? 0);
          // The amplifier has 10 dB less gain behind the pad than the exercises' one
          if ((before.state.attenuationDb ?? 0) >= 10) {
            expect(outcome(now)).toEqual(outcome(before));
          } else {
            short++;
            expect(gain).toBeLessThanOrEqual(15);
            expect(now.state.attenuationDb).toBe(0);
            expect(now.state.outputPower).toBeLessThan(before.state.outputPower);
            expect(now.getAlarms()).toContain('HPA ALC at maximum gain - drive too low for the setpoint');
          }
        }
      }
    }

    expect(short).toBeGreaterThan(0);
    expect(highestDbm).toBeCloseTo(CONVERTER_PSAT_DBM - PAD_DB, 1);
    expect(highestDbm).toBeLessThan(HPA_INPUT_LIMIT_DBM);
  }, 30_000);

  it('with level control off, the back-off acts from 10 dB up, where the outputs are as before', () => {
    const fixed = (backOff: number, config = base) => at(config, {}, { backOff, isAlcEnabled: false });

    for (const backOff of [10, 15, 30]) expect(outcome(fixed(backOff))).toEqual(outcome(fixed(backOff, withoutPad(base))));
    expect(fixed(0).state.outputPower).toBe(fixed(10).state.outputPower);
  });

  it('the station limit holds back-off 0 dB at 59.0 dBm; without level control only the alarm and the trip are left', () => {
    expect(at(base, {}, { backOff: 0 }).isOverStationLimit).toBe(false);
    expect(at(station, {}, { backOff: 1 }).isLimiting).toBe(false);
    expect(at(station, {}, { backOff: 0 }).isLimiting).toBe(true);
    expect(at(station, {}, { backOff: 0 }).state.outputPower).toBeCloseTo(59, 6);
    expect(at(station, {}, { backOff: 0 }).getAlarms()).toEqual(at(base, {}, { backOff: 1 }).getAlarms());
    expect(at(station, {}, { isAlcEnabled: false }).getAlarms()).toContain('HPA output over station limit (63.2 dBm, limit 59.0 dBm)');
    expect(at(station, {}, { isAlcEnabled: false, isHpaEnabled: false }).isOverStationLimit).toBe(false);
  });

  it('a hotter modem cannot push the converter past saturation', () => {
    const hot = { ...modem, ifSignal: { ...modem.ifSignal, power: 20 as dBm } };

    expect(at(base, { gain: 70 }, {}, [hot, { ...second, ifSignal: { ...second.ifSignal, power: 20 as dBm } }]).state.inputPower).toBeLessThan(CONVERTER_PSAT_DBM - PAD_DB + 0.05);
  });

  it('level control runs out at both ends: saturated drive at 10 dB back-off, and no converter gain at 0 dB', () => {
    const high = at(base, { gain: 50 }, { backOff: 10 });
    const low = at(base, { gain: 0 }, { backOff: 0 });

    expect(high.state.attenuationDb).toBe(30);
    expect(high.state.outputPower - 50).toBeGreaterThan(0.05);
    expect(high.state.outputPower - 50).toBeLessThan(0.1);
    expect(high.getAlarms()).toEqual(['HPA ALC at minimum gain - drive too high']);
    expect(low.state.attenuationDb).toBe(0);
    expect(low.state.outputPower).toBeCloseTo(43, 1);
    expect(low.getAlarms()).toEqual(['HPA ALC at maximum gain - drive too low for the setpoint']);
  });

  it('a lost pad raises the input alarm at the normal converter gain, also with the output disabled', () => {
    const inputAlarms = (config: RFFrontEndState, gain: number, hpa: object = {}) =>
      at(config, { gain }, hpa)
        .getAlarms()
        .filter((alarm) => alarm.startsWith('HPA input overdrive'));

    expect(inputAlarms(base, 23)).toEqual([]);
    expect(inputAlarms(padLost, 22)).toEqual([]);
    expect(inputAlarms(padLost, 23)).toEqual(['HPA input overdrive (16.0 dBm, limit 15.0 dBm)']);
    expect(inputAlarms(padLost, 23, { isHpaEnabled: false })).toHaveLength(1);
    expect(inputAlarms(padLost, 23, { isPowered: false })).toEqual([]);
    expect(at(padLost, {}, {}).state.outputPower).toBeCloseTo(55.7, 1);
  });

  it('a front end with no authored limit has no input alarm', () => {
    const { hpaInputLimitDbm: _limit, ...noLimit } = padLost;

    expect(at(noLimit as RFFrontEndState, { gain: 50 }, {}).isInputOverdriven).toBe(false);
  });
});

/**
 * The physical configuration against every C1 mission. Missions and stations come from the scenario files, so a new
 * mission is checked without an edit here.
 */
describe('every C1 mission on the rack equipment', () => {
  /** Starting states that are wrong on purpose. The exercise corrects them before the carrier is keyed. */
  const WRONG_START: Record<string, 'if' | 'rf'> = {
    'S6 VT-01': 'rf', // 7500 - 1050 = 6450 MHz, muted
    'S7 VT-01': 'if', // 950 MHz, 9 MHz wide, not transmitting
  };

  const rows = scenarios.flatMap((scenario) => stationsOf(scenario).map((station) => ({ name: `S${scenario.number} ${station.id}`, scenario, station })));

  it('reads one mission from every scenario file, each with a Vermont station', () => {
    expect(scenarios).toHaveLength(Object.keys(scenarioModules).length);
    expect(new Set(scenarios.map((s) => s.number)).size).toBe(scenarios.length);
    expect(scenarios.length).toBeGreaterThanOrEqual(24);
    for (const scenario of scenarios) expect(vermont(scenario).rfFrontEnds).toHaveLength(1);
  });

  it('S13 and S24 are the missions on the air with too much converter gain', () => {
    const hot = rows.filter(({ station }) => {
      const { buc } = station.rfFrontEnds[0] as RFFrontEndState;
      return buc.isPowered && !buc.isMuted && !buc.isLoopback && buc.gain > 23;
    });

    expect(hot.map(({ name }) => name)).toEqual(['S13 VT-01', 'S24 ME-02']);
  });

  describe.each(rows)('$name', ({ name, scenario, station }) => {
    const config = station.rfFrontEnds[0] as RFFrontEndState;
    const modems = modemsOf(station).filter((m) => m.ifSignal);
    const lo = config.buc.loFrequency as number;
    const own = <T extends { station?: string }>(conditions: T[]) => conditions.filter((c) => (c.station ?? 'VT-01') === station.id);
    const asked = (type: string) => own(conditionsOf(scenario, type));
    const keyed = {
      ...config,
      buc: { ...config.buc, isPowered: true, isMuted: false, isLoopback: false },
      hpa: { ...config.hpa, isPowered: true, isHpaEnabled: true },
    } as RFFrontEndState;
    const keyedModems = modems.slice(0, 1).map((m) => ({ ...m, isTransmitting: true }));

    it('frequencies and occupied bandwidth fit the converter and the filters', () => {
      const inUse = modems.filter((m) => m.isTransmitting || station.id === 'VT-01');
      const wrong = WRONG_START[name];
      const askedMHz = asked('tx-modem-frequency-set').map((c) => mhz(c.params.frequency as number));
      const askedBw = asked('tx-modem-bandwidth-set').map((c) => mhz(c.params.bandwidth as number));
      const plans = [
        ...inUse.map((m) => ({ ifMHz: mhz(m.ifSignal.frequency), bw: mhz(m.ifSignal.bandwidth), wrong })),
        ...askedMHz.flatMap((ifMHz) => (askedBw.length ? askedBw : [mhz(inUse[0].ifSignal.bandwidth)]).map((bw) => ({ ifMHz, bw, wrong: undefined }))),
      ];

      for (const plan of plans) {
        expect(CONVERTER.loMHz).toContain(lo);
        expect(fits(plan.ifMHz, plan.bw, CONVERTER.ifMHz)).toBe(plan.wrong !== 'if');
        expect(fits(lo - plan.ifMHz, plan.bw, CONVERTER.rfMHz)).toBe(plan.wrong !== 'rf');
        expect(fits(lo - plan.ifMHz, plan.bw, [mhz(config.buc.filterLowHz), mhz(config.buc.filterHighHz)])).toBe(true);
      }
      for (const receiver of station.receivers ?? []) {
        for (const m of receiver.modems ?? []) expect(fits(m.frequency as number, m.bandwidth as number, CONVERTER.ifMHz)).toBe(true);
      }
    });

    it('J1 stays under +15 dBm as the mission starts, keyed as it stands, and at every converter gain it asks for', () => {
      const gains = asked('buc-gain-set').map(({ params }) => (params.gain as number) + ((params.gainTolerance as number) ?? 0));
      const states = [
        run(frontEndOf(config, modems)),
        run(frontEndOf(keyed, keyedModems)),
        ...gains.map((gain) => run(frontEndOf({ ...keyed, buc: { ...keyed.buc, gain: gain as dB } }, keyedModems))),
      ];

      expect(config.cables?.bucToHpa).toBe(PAD_DB);
      for (const { hpaModule } of states) {
        expect(hpaModule.state.inputPower).toBeLessThan(HPA_INPUT_LIMIT_DBM);
        expect(hpaModule.isInputOverdriven).toBe(false);
      }
    });

    it('output, back-off, IM3, temperature and alarms are those of the chain without the pad', () => {
      const compare = (state: RFFrontEndState, carriers: Partial<TransmitterModem>[]) => {
        const observe = (c: RFFrontEndState) => {
          EventBus.destroy();
          SimClock.reset();
          Rng.setSeed(1234);
          const frontEnd = run(frontEndOf(c, carriers), 2);
          return { hpa: outcome(frontEnd.hpaModule), alarms: frontEnd.getStatusAlarms(1) };
        };
        expect(observe(state)).toEqual(observe(withoutPad(state)));
      };

      compare(config, modems);
      compare(keyed, keyedModems);
    });

    it('LNB gain is one of the two of the equipment specification', () => {
      // ME-02 is out of service in some missions: LNB off, no gain set
      if (station.id === 'VT-01' || config.lnb.isPowered) expect(LNB_GAINS_DB).toContain(config.lnb.gain);
      for (const { params } of asked('lnb-gain-set')) expect(LNB_GAINS_DB).toContain(params.gain);
    });

    it('standby load takes the amplifier as it stands and saturated', () => {
      const { hpaModule } = run(frontEndOf(keyed, keyedModems));

      expect(watts(hpaModule.state.outputPower)).toBeLessThan(LOAD_W);
      expect(watts(hpaModule.psatDbm)).toBeLessThan(LOAD_W);
    });
  });
});

// Filled in from the rack elevation of package 59-B. `todo` is counted apart from passed tests until then.
describe('RACK ELEVATION (59-B)', () => {
  it.todo('unit heights fit rack 1 and rack 2');
  it.todo('unit depth, cooling and service clearance');
  it.todo('cable routing');
  it.todo('LNB specification covers 60 and 65 dB; pad and J1 are labeled 20 dB and +15 dBm max');
});

describe('standby load', () => {
  // The simulation has one amplifier. The two are the same model on the same drive, so whichever the waveguide switch
  // takes off the antenna sends the load what this one puts out.
  const base = vermontGroundStation.rfFrontEnds[0] as RFFrontEndState;
  const outputW = (hpa: object, buc: object = {}, station = base) => {
    const config = { ...station, hpa: { ...base.hpa, ...hpa }, buc: { ...base.buc, ...buc } };
    return watts(run(frontEndOf(config, [modemsOf(vermontGroundStation)[0]])).hpaModule.state.outputPower);
  };

  it('gets 100 W at the usual 10 dB back-off, 501 W at 3 dB and 794 W, the station limit, at 0 dB', () => {
    expect(outputW({ backOff: 10 })).toBeCloseTo(100, 0);
    expect(outputW({ backOff: 3 })).toBeCloseTo(501, 0);
    expect(outputW({ backOff: 3 })).toBeGreaterThan(OLD_LOAD_W);
    expect(outputW({ backOff: 0 })).toBeCloseTo(794, 0);
    expect(outputW({ backOff: 0 }, {}, unprotected(base))).toBeCloseTo(1000, 0);
  });

  it('2.7 kW covers the amplifier at any setting, saturated included', () => {
    const { psatDbm } = run(frontEndOf(base)).hpaModule;

    expect(watts(psatDbm)).toBeLessThan(LOAD_W);
    for (const isAlcEnabled of [true, false]) {
      for (const gain of [23, 33, 50]) {
        for (const backOff of [0, 2, 10, 30]) expect(outputW({ backOff, isAlcEnabled }, { gain }, unprotected(base))).toBeLessThanOrEqual(watts(psatDbm) + 1e-6);
      }
    }
  });

  it('gets nothing to speak of from a disabled amplifier or a muted converter', () => {
    expect(outputW({ isHpaEnabled: false, isHpaSwitchEnabled: false })).toBeLessThan(1e-9);
    expect(outputW({}, { isMuted: true })).toBeLessThan(1e-9);
  });
});

describe('transmit leakage into the LNB', () => {
  /** Figure on the OMT plate. The simulated OMT has no such parameter. */
  const OMT_TX_RX_ISOLATION_DB = 80;
  const base = vermontGroundStation.rfFrontEnds[0] as RFFrontEndState;

  it('would compress the LNB at every back-off without a transmit reject filter', () => {
    const frontEnd = run(frontEndOf(base));
    const lnbInputP1dbDbm = 10 - base.lnb.gain + 1;
    const leakDbm = (hpaDbm: number) => hpaDbm - OMT_TX_RX_ISOLATION_DB;

    expect(lnbInputP1dbDbm).toBe(-54);
    expect(leakDbm(50) - lnbInputP1dbDbm).toBe(24);
    expect(leakDbm(60) - lnbInputP1dbDbm).toBe(34);
    expect(leakDbm(frontEnd.hpaModule.psatDbm) - lnbInputP1dbDbm).toBeCloseTo(38.1, 0);
  });

  it('is not simulated: full transmit power leaves the LNB input as it was', () => {
    const loud = run(frontEndOf({ ...unprotected(base), hpa: { ...base.hpa, backOff: 0 } }, [modemsOf(vermontGroundStation)[0]]));

    expect(loud.hpaModule.state.outputPower).toBeCloseTo(60, 1);
    expect(loud.lnbModule.postLNASignals).toEqual([]);
  });
});
