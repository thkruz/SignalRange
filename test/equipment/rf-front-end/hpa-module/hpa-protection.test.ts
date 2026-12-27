import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroundStationConfig } from '../../../../src/assets/ground-station/ground-station-state';
import { vermontGroundStation } from '../../../../src/campaigns/nats/ground-stations';
import type { RFFrontEndCore, RFFrontEndState } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { classifyRfAlarmSeverity } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import type { TransmitterModem } from '../../../../src/equipment/transmitter/transmitter';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { HpaProtectionPanel } from '../../../../src/pages/mission-control/tabs/hpa-protection-panel';
import { Rng } from '../../../../src/simulation/rng';
import { FIXED_STEP_MS, SimClock } from '../../../../src/simulation/sim-clock';

const base = (vermontGroundStation as GroundStationConfig).rfFrontEnds[0] as RFFrontEndState;
const modem = vermontGroundStation.transmitters?.[0]?.modems?.[0] as TransmitterModem;
const second = { ...modem, modem_number: 2, ifSignal: { ...modem.ifSignal, signalId: 'second', frequency: (modem.ifSignal.frequency + 50e6) as never } };

let frontEnd: RFFrontEndCore;
let logged: string[];
const hpa = () => frontEnd.hpaModule;

function build(hpaState: object = {}, buc: object = {}, station: object = {}, modems = [modem]): void {
  document.body.innerHTML = '<div id="fe"></div>';
  const config = { ...base, ...station, hpa: { ...base.hpa, ...hpaState }, buc: { ...base.buc, ...buc } } as RFFrontEndState;
  frontEnd = createRFFrontEnd('fe', config);
  frontEnd.connectTransmitter({ state: { modems }, isModemInIntermittentDropout: () => false } as never);
}

function run(seconds: number): void {
  for (let i = 0; i < Math.round((seconds * 1000) / FIXED_STEP_MS); i++) {
    SimClock.step();
    frontEnd.update();
  }
}

beforeEach(() => {
  EventBus.destroy();
  SimClock.reset();
  Rng.setSeed(1234);
  logged = [];
  EventBus.getInstance().on(Events.EQUIPMENT_ACTION, ({ message }) => logged.push(message));
});

afterEach(() => {
  EventBus.destroy();
  document.body.innerHTML = '';
});

describe('station output limit', () => {
  it('back-off 0 dB holds 59.0 dBm, says so, logs once, and leaves the setting as the operator put it', () => {
    build({ backOff: 0 });
    run(600);

    expect(hpa().state.outputPower).toBeCloseTo(59, 6);
    expect(hpa().state.backOff).toBe(0);
    expect(hpa().isLimiting).toBe(true);
    expect(hpa().isTripped).toBe(false);
    expect(hpa().getAlarms().join()).not.toContain('limit');
    expect(logged).toEqual(['HPA output limiting at the station limit (59.0 dBm, 794 W)']);
  });

  it('the amplifier is the one of a 1 dB back-off: same curve, IM3, heat and overdrive', () => {
    const observe = (backOff: number) => {
      build({ backOff });
      run(60);
      const { outputPower, imdLevel, temperature, isOverdriven, outputBackoffDb, attenuationDb, gain } = hpa().state;

      return { outputPower, imdLevel, temperature, isOverdriven, outputBackoffDb, attenuationDb, gain, p1db: hpa().p1db, psat: hpa().psatDbm };
    };

    const held = observe(0);
    expect(held).toEqual(observe(1));
    expect(held).toMatchObject({ isOverdriven: true, p1db: 60 });
    expect(held.psat).toBeCloseTo(64.1, 1);
  });

  it('holds at once when the back-off is applied, and starts a new episode after it was raised again', () => {
    build();
    run(1);
    for (const backOff of [0, 10, 0.5]) {
      hpa().handleBackOffChange(backOff);
      expect(hpa().state.outputPower).toBeLessThanOrEqual(59 + 1e-9);
      expect(hpa().isLimiting).toBe(backOff < 1);
      run(1);
    }

    expect(logged.filter((line) => line.includes('limiting'))).toHaveLength(2);
  });

  it('two carriers share the 59.0 dBm', () => {
    build({ backOff: 0 }, {}, {}, [modem, second]);
    run(5);

    expect(hpa().outputSignals).toHaveLength(2);
    expect(10 * Math.log10(hpa().outputSignals.reduce((sum, { power }) => sum + 10 ** (power / 10), 0))).toBeCloseTo(59, 6);
    expect(hpa().isLimiting).toBe(true);
    expect(hpa().isTripped).toBe(false);
  });

  it('does not claim to limit when the drive is too weak to reach the limit', () => {
    build({ backOff: 0 }, { gain: 0 });
    run(1);

    expect(hpa().state.outputPower).toBeLessThan(59);
    expect(hpa().isLimiting).toBe(false);
    expect(logged).toEqual([]);
  });

  it('a station without the settings has neither: the amplifier runs as before', () => {
    build({ backOff: 0, isAlcEnabled: false }, {}, { hpaOutputLimitDbm: undefined, hpaTripDbm: undefined });
    run(5);

    expect(hpa().isProtected).toBe(false);
    expect(frontEnd.saveState.deviceMemory?.hpa).not.toHaveProperty('trip');
    expect(frontEnd.saveState.deviceMemory?.hpa).not.toHaveProperty('limiter');
    expect(hpa().state.outputPower).toBeGreaterThan(62);
    expect(hpa().state.isHpaEnabled).toBe(true);
  });
});

describe('high power trip', () => {
  const expectTripped = () => {
    expect(hpa().isTripped).toBe(true);
    expect(hpa().state).toMatchObject({ isHpaEnabled: false, isHpaSwitchEnabled: false });
    expect(hpa().outputSignals).toEqual([]);
  };
  const tripWithAlcOff = () => {
    build({ isAlcEnabled: false });
    run(1);
    expectTripped();
  };

  it('level control off: cuts and latches after the delay, with the alarm and one log entry', () => {
    build({ isAlcEnabled: false });
    run(0.15);
    expect(hpa().state.outputPower).toBeGreaterThan(59.5);
    expect(hpa().isTripped).toBe(false);

    run(0.85);
    expectTripped();
    expect(hpa().getAlarms()).toEqual(['HPA high power trip (63.2 dBm) - output latched off']);
    expect(classifyRfAlarmSeverity(hpa().getAlarms()[0])).toBe('error');
    expect(logged).toEqual([expect.stringMatching(/^HPA high power trip at 63\.2 dBm, \d+ W\. Output off and latched\. Cause: level control off$/u)]);
  });

  it('a lost pad trips once the drive is above the level control range', () => {
    build({}, { gain: 50 }, { cables: {} });
    run(1);

    expectTripped();
    expect(hpa().tripText).toContain('Cause: input overdrive');
  });

  it('a lost pad with level control off names both', () => {
    build({ isAlcEnabled: false, backOff: 30 }, {}, { cables: {} });
    run(1);

    expectTripped();
    expect(hpa().tripText).toContain('level control off, input overdrive');
  });

  it('driven far past saturation the output folds back below the trip point: no trip, the input alarm is the warning', () => {
    build({ isAlcEnabled: false }, {}, { cables: {} });
    run(5);

    expect(hpa().state.outputPower).toBeCloseTo(54.1, 1);
    expect(hpa().isTripped).toBe(false);
    expect(hpa().getAlarms().join()).toContain('HPA input overdrive');
  });

  it('two carriers trip on their total, each below the trip point', () => {
    build({ isAlcEnabled: false, backOff: 17 }, {}, {}, [modem, second]);
    SimClock.step();
    frontEnd.update();
    for (const { power } of hpa().outputSignals) expect(power).toBeLessThan(59.5);
    expect(hpa().state.outputPower).toBeGreaterThan(59.5);

    run(1);
    expectTripped();
  });

  it('acts when the limiter fails', () => {
    build({ backOff: 0 });
    frontEnd.device.hpa.setLimiterFailed(true);
    run(1);

    expectTripped();
    expect(hpa().tripText).toBe('60.0 dBm. Cause: level control fault');
    expect(hpa().isLimiting).toBe(false);
  });

  it('does not work from the reading level control uses', () => {
    build({ isAlcEnabled: false });
    const update = frontEnd.device.hpa.update.bind(frontEnd.device.hpa);
    frontEnd.device.hpa.update = (input) => {
      const events = update(input);
      hpa().state.outputPower = 10 as never;

      return events;
    };
    run(1);

    expect(hpa().isTripped).toBe(true);
  });

  it('a peak shorter than the delay does not trip, and peaks do not add up', () => {
    build();
    for (let i = 0; i < 20; i++) {
      hpa().handleAlcToggle(false);
      run(0.1);
      hpa().handleAlcToggle(true);
      run(0.05);
    }

    expect(hpa().isTripped).toBe(false);
  });

  it('one long step over the trip point does not trip on its own', () => {
    build({ isAlcEnabled: false });
    run(0.05);
    SimClock.advanceRun(60_000);
    hpa().handleAlcToggle(true);
    run(1);

    expect(hpa().isTripped).toBe(false);
  });

  it('acts in Local at the rack too, where the console cannot reset it', () => {
    build({ isAlcEnabled: false }, {}, { isHpaLocal: true });
    run(1);

    expectTripped();
    expect(hpa().handleTripReset()).toBe('HPA is in Local at the rack');
    expect(hpa().isTripped).toBe(true);
  });

  it('stays latched through switching, level control and a power cycle', () => {
    tripWithAlcOff();
    const stillTripped = () => {
      run(0.5);
      expectTripped();
    };

    hpa().handleHpaToggle();
    stillTripped();
    hpa().handleHpaToggle();
    stillTripped();
    hpa().handleAlcToggle(true);
    hpa().handleBackOffChange(20);
    stillTripped();
    hpa().handlePowerToggle(false, vi.fn());
    run(1);
    expect(hpa().getAlarms()).toHaveLength(1);
    expect(hpa().handleTripReset()).toBe('HPA power is off');
    hpa().handlePowerToggle(true, vi.fn());
    stillTripped();
    hpa().state.isHpaEnabled = true;
    stillTripped();
    expect(hpa().getEnableBlockReason()).toBe('high power trip is latched, reset it first');
  });

  it('reset leaves the output off; with the cause gone it runs again, with the cause present it trips again', () => {
    tripWithAlcOff();
    expect(hpa().handleTripReset()).toBeNull();
    expect(hpa().getAlarms()).toEqual([]);
    run(1);
    expect(hpa().state.isHpaEnabled).toBe(false);

    hpa().handleHpaToggle();
    run(1);
    expectTripped();
    expect(logged.filter((line) => line.startsWith('HPA high power trip at'))).toHaveLength(2);

    hpa().handleAlcToggle(true);
    hpa().handleTripReset();
    hpa().handleHpaToggle();
    run(5);
    expect(hpa().state.outputPower).toBeCloseTo(50, 1);
    expect(hpa().isTripped).toBe(false);
    expect(logged).toContain('HPA high power trip reset. Output stays off until enabled');
  });

  it('a checkpoint keeps the latch, and one from before the trip clears it', () => {
    build();
    run(1);
    const before = JSON.parse(JSON.stringify(frontEnd.saveState));
    tripWithAlcOff();
    const tripped = JSON.parse(JSON.stringify(frontEnd.saveState));

    build();
    frontEnd.sync(tripped);
    run(1);
    expectTripped();
    expect(hpa().tripText).toContain('63.2 dBm');

    frontEnd.sync(before);
    run(1);
    expect(hpa().isTripped).toBe(false);
    expect(hpa().state.outputPower).toBeCloseTo(50, 1);

    const old = structuredClone(before);
    delete old.deviceMemory.hpa.trip;
    delete old.deviceMemory.hpa.limiter;
    build({ isAlcEnabled: false });
    run(1);
    frontEnd.sync(old);
    expect(hpa().isTripped).toBe(false);
  });

  it('a checkpoint while limiting does not log the episode again', () => {
    build({ backOff: 0 });
    run(1);
    const save = JSON.parse(JSON.stringify(frontEnd.saveState));
    build({ backOff: 0 });
    frontEnd.sync(save);
    run(1);

    expect(hpa().isLimiting).toBe(true);
    expect(logged).toHaveLength(1);
  });

  it('without a trip point the same fault keeps radiating', () => {
    build({ isAlcEnabled: false }, {}, { hpaTripDbm: undefined });
    run(5);

    expect(hpa().state.outputPower).toBeGreaterThan(62);
    expect(hpa().getAlarms()).toContain('HPA output over station limit (63.2 dBm, limit 59.0 dBm)');
  });
});

describe('trip reset on the HPA card', () => {
  const el = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const openPanel = () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div id="card"><div id="hpa-protection" class="d-none"><span id="hpa-limit-status"></span><span id="hpa-trip-status"></span>
        <div id="hpa-trip-note"></div><button id="hpa-trip-cover" disabled></button><button id="hpa-trip-reset" disabled></button></div></div>`
    );
    const panel = new HpaProtectionPanel(hpa(), el('card'), vi.fn());
    panel.sync();

    return panel;
  };

  it('needs the cover lifted, and drops the cover after the reset', () => {
    build({ isAlcEnabled: false });
    run(1);
    openPanel();
    expect(el('hpa-trip-status').textContent).toBe('TRIPPED');
    expect(el('hpa-trip-reset').disabled).toBe(true);

    el('hpa-trip-cover').click();
    expect(document.activeElement).toBe(el('hpa-trip-reset'));
    el('hpa-trip-reset').click();

    expect(hpa().isTripped).toBe(false);
    expect(el('hpa-trip-status').textContent).toBe('Ready');
    expect([el('hpa-trip-cover').disabled, el('hpa-trip-reset').disabled]).toEqual([true, true]);
  });

  it('shows LIMITING, and why a reset was refused', () => {
    build({ backOff: 0 });
    run(1);
    openPanel().dispose();
    expect(el('hpa-limit-status').textContent).toBe('LIMITING');

    build({ isAlcEnabled: false });
    run(1);
    hpa().handlePowerToggle(false, vi.fn());
    const panel = openPanel();
    el('hpa-trip-cover').click();
    el('hpa-trip-reset').click();
    panel.sync();
    expect(el('hpa-trip-note').textContent).toBe('Reset refused: HPA power is off');
    expect(hpa().isTripped).toBe(true);
  });

  it('is hidden at a station without the protection', () => {
    build({}, {}, { hpaOutputLimitDbm: undefined, hpaTripDbm: undefined });
    openPanel();
    expect(el('hpa-protection').classList.contains('d-none')).toBe(true);
  });
});
