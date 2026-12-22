/**
 * What SignalRange adds around the klgs front end: alarm wording, and saves with and without device memory.
 */
import type { Milliseconds } from 'ootk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RFFrontEndCore, RFFrontEndState } from '../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';
import { Rng } from '../../../src/simulation/rng';
import { FIXED_STEP_MS, SimClock } from '../../../src/simulation/sim-clock';

function steps(seconds: number): void {
  for (let step = 0; step < Math.round((seconds * 1000) / FIXED_STEP_MS); step++) {
    SimClock.step();
    EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS as Milliseconds);
  }
}

function build(): RFFrontEndCore {
  document.body.innerHTML = '<div id="test-root"></div>';
  EventBus.getInstance().clear(Events.UPDATE);
  return createRFFrontEnd('test-root');
}

let frontEnd: RFFrontEndCore;

beforeEach(() => {
  SimClock.reset();
  Rng.setSeed(1234);
  frontEnd = build();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  EventBus.getInstance().clear(Events.UPDATE);
  document.body.innerHTML = '';
});

describe('alarm wording', () => {
  const wording = {
    lnb: [
      [{ code: 'lnb.reference-unlocked' }, 'LNB not locked to reference'],
      [{ code: 'lnb.noise-temperature-high', noiseTemperatureK: 123.4 }, 'LNB noise temperature high (123 K)'],
      [{ code: 'lnb.noise-figure-degraded', noiseFigureDb: 1.234 }, 'LNB noise figure degraded (1.23 dB)'],
      [{ code: 'lnb.input-overload', compressionDb: 2.34 }, 'LNB input overload (2.3 dB) - gain compression'],
    ],
    buc: [
      [{ code: 'buc.acquiring-reference' }, 'BUC acquiring 10 MHz reference'],
      [{ code: 'buc.not-locked' }, 'BUC not locked to reference'],
      [{ code: 'buc.frequency-error', errorHz: 61_230 }, 'BUC frequency error: 61.2 kHz'],
      [{ code: 'buc.near-saturation', outputPowerDbm: 29.44 }, 'BUC approaching saturation (29.4 dBm)'],
      [{ code: 'buc.over-temperature', temperatureC: 71.26 }, 'BUC over-temperature (71.3 °C)'],
      [{ code: 'buc.cooling-fault', thermalOffsetC: 0, coolingFactor: 0.5 }, 'BUC cooling fault - fan/heatsink degraded'],
      [{ code: 'buc.high-current', currentA: 4.567 }, 'BUC high current draw (4.57 A)'],
      [{ code: 'buc.phase-noise-degraded' }, 'BUC phase noise degraded (unlocked)'],
      [{ code: 'buc.loopback' }, 'BUC in loopback mode'],
    ],
    hpa: [
      [{ code: 'hpa.overdrive', imdDbc: -21.26 }, 'HPA overdrive (IM3 -21.3 dBc) - IMD degradation'],
      [{ code: 'hpa.overdrive', imdDbc: null }, 'HPA overdrive - IMD degradation'],
      [{ code: 'hpa.alc-at-max-gain' }, 'HPA ALC at maximum gain - drive too low for the setpoint'],
      [{ code: 'hpa.alc-at-min-gain' }, 'HPA ALC at minimum gain - drive too high'],
      [{ code: 'hpa.over-temperature', temperatureC: 90.2 }, 'HPA over-temperature (90°C)'],
      [{ code: 'hpa.no-buc-power' }, 'HPA enabled without BUC power'],
    ],
    agc: [
      [{ code: 'agc.noise-only' }, 'AGC on noise only - passband power is noise, no traffic carrier'],
      [{ code: 'agc.max-gain', gainDb: 30 }, 'AGC at max gain (30.0 dB) - weak signal'],
      [{ code: 'agc.min-gain', gainDb: -30 }, 'AGC at min gain (-30.0 dB) - possible interference'],
    ],
    filter: [[{ code: 'if-filter.insertion-loss-high', insertionLossDb: 3.26 }, 'Filter insertion loss high (3.3 dB)']],
    notchFilter: [[{ code: 'notch-filter.overlap', first: 1, second: 3 }, 'Notch 1 and 3 overlap']],
    coupler: [[{ code: 'coupler.same-tap', tapPoint: 'RX IF' }, 'Both tap points set to same location']],
    gpsdo: [
      [{ code: 'gpsdo.not-locked' }, 'GPSDO not locked'],
      [{ code: 'gpsdo.gnss-lost' }, 'GNSS signal lost'],
      [{ code: 'gpsdo.holdover', errorUs: 12.34 }, 'GPSDO in holdover (12.3 μs error)'],
      [{ code: 'gpsdo.holdover-near-limit', errorUs: 31 }, 'GPSDO holdover approaching limit (>30 μs)'],
      [{ code: 'gpsdo.oven-temperature', temperatureC: 60.04 }, 'GPSDO oven temperature out of range (60.0 °C)'],
      [{ code: 'gpsdo.self-test-failed' }, 'GPSDO self-test failed'],
    ],
  } as const;

  it.each(Object.keys(wording) as (keyof typeof wording)[])('%s conditions read as the panel text', (key) => {
    const rows: readonly (readonly [object, string])[] = wording[key];
    vi.spyOn(frontEnd.device[key], 'conditions').mockReturnValue(rows.map(([condition]) => condition) as never);

    expect(frontEnd[`${key}Module`].getAlarms()).toEqual(rows.map(([, text]) => text));
  });

  it('raises the damaging-noise event, not an alarm, for an HPA behind a muted BUC', () => {
    vi.spyOn(frontEnd.device.hpa, 'conditions').mockReturnValue([{ code: 'hpa.amplifying-noise', isBucMuted: true, isBucOff: false }]);
    expect(frontEnd.hpaModule.getAlarms()).toEqual([]);
  });
});

describe('saves', () => {
  /** A cold GPSDO, an LNB just switched on and a BUC still pulling in: everything that has a pending time */
  function busy(): void {
    frontEnd.gpsdoModule.handlePowerToggle(false);
    frontEnd.gpsdoModule.state.temperature = 25;
    frontEnd.gpsdoModule.handlePowerToggle(true);
    frontEnd.lnbModule.handlePowerToggle(false);
    steps(1);
    frontEnd.lnbModule.handlePowerToggle(true);
    steps(20);
  }

  const settled = (state: RFFrontEndState) => ({
    warmup: state.gpsdo.warmupTimeRemaining,
    oven: state.gpsdo.temperature,
    lnbK: state.lnb.noiseTemperature,
    lnbC: state.lnb.temperature,
    lnbLocked: state.lnb.isExtRefLocked,
  });

  it('a save taken mid warm-up continues as if it was never taken', () => {
    busy();
    const save = JSON.parse(JSON.stringify(frontEnd.saveState)) as RFFrontEndState;
    steps(30);
    const expected = settled(frontEnd.state);

    SimClock.reset();
    frontEnd = build();
    frontEnd.sync(save);
    steps(30);

    expect(save.deviceMemory).toBeDefined();
    expect(expected.warmup).toBeGreaterThan(0);
    expect(settled(frontEnd.state).warmup).toBe(expected.warmup);
    expect(settled(frontEnd.state).lnbLocked).toBe(expected.lnbLocked);
    expect(settled(frontEnd.state).lnbK).toBeCloseTo(expected.lnbK, 1);
    expect(settled(frontEnd.state).lnbC).toBeCloseTo(expected.lnbC, 1);
    expect(settled(frontEnd.state).oven).toBeCloseTo(expected.oven, 1);
  });

  it('an older save without device memory loads and runs on from its settings', () => {
    busy();
    frontEnd.bucModule.handleGainChange(17);
    frontEnd.agcModule.state.targetLevel = -25 as never;
    const { deviceMemory, ...save } = JSON.parse(JSON.stringify(frontEnd.saveState)) as RFFrontEndState;
    const warmup = save.gpsdo.warmupTimeRemaining;

    SimClock.reset();
    frontEnd = build();
    frontEnd.sync(save);

    expect(deviceMemory).toBeDefined();
    expect(frontEnd.bucModule.state.gain).toBe(17);
    expect(frontEnd.agcModule.state.targetLevel).toBe(-25);
    expect(frontEnd.gpsdoModule.state.warmupTimeRemaining).toBe(warmup);
    steps(10);
    expect(frontEnd.gpsdoModule.state.warmupTimeRemaining).toBe(warmup - 10);
    expect(Number.isFinite(frontEnd.lnbModule.state.noiseTemperature)).toBe(true);
  });

  it('an autosave synced back into the running equipment leaves it running', () => {
    busy();
    const device = frontEnd.device;
    const carrier = { power: -60 } as never;
    device.lnb.outputs = [carrier];
    device.agc.outputs = [carrier];

    frontEnd.sync(JSON.parse(JSON.stringify(frontEnd.saveState)));

    expect(frontEnd.device).toBe(device);
    expect(frontEnd.lnbModule.ifSignals).toEqual([carrier]);
    expect(frontEnd.agcModule.outputSignals).toEqual([carrier]);
  });

  it('a save without device memory goes into the running devices and keeps the carriers until the next step', () => {
    const carrier = { power: -60 } as never;
    frontEnd.device.omt.outputs = { rx: [carrier], tx: [], txDistortion: [] };
    for (const key of ['buc', 'hpa', 'lnb', 'filter', 'notchFilter', 'agc'] as const) frontEnd.device[key].outputs = [carrier];
    const { device } = frontEnd;

    const { deviceMemory, ...save } = frontEnd.saveState;
    frontEnd.sync(save);

    expect(deviceMemory).toBeDefined();
    expect(frontEnd.device).toBe(device);
    expect(frontEnd.omtModule.rxSignalsOut).toEqual([carrier]);
    for (const key of ['buc', 'hpa', 'lnb', 'filter', 'notchFilter', 'agc'] as const) expect(frontEnd.device[key].outputs).toEqual([carrier]);
  });

  it('a save loaded with its device memory goes into the running devices', () => {
    busy();
    const save = JSON.parse(JSON.stringify(frontEnd.saveState)) as RFFrontEndState;
    const warmup = save.gpsdo.warmupTimeRemaining;
    const { device } = frontEnd;
    const { state } = frontEnd.gpsdoModule;
    steps(10);

    frontEnd.sync(save);

    expect(frontEnd.device).toBe(device);
    expect(frontEnd.gpsdoModule.state).toBe(state);
    expect(state.warmupTimeRemaining).toBe(warmup);
  });

  it('developer mode warms the GPSDO up in 20 s, and a save made in it does not carry that out', () => {
    const simulation = { isDeveloperMode: true };
    vi.stubGlobal('signalRange', { simulationManager: simulation });
    frontEnd = build();
    frontEnd.gpsdoModule.handlePowerToggle(false);
    frontEnd.gpsdoModule.state.temperature = 25;
    steps(1);
    frontEnd.gpsdoModule.handlePowerToggle(true);
    const countdown = frontEnd.gpsdoModule.state.warmupTimeRemaining;
    steps(20);
    const warmed = { ...frontEnd.gpsdoModule.state };
    const save = JSON.parse(JSON.stringify(frontEnd.saveState)) as RFFrontEndState;
    simulation.isDeveloperMode = false;
    frontEnd.sync(save);

    expect(countdown).toBeLessThanOrEqual(20);
    expect(warmed.warmupTimeRemaining).toBe(0);
    expect(warmed.isLocked).toBe(true);
    expect(warmed.temperature).toBeGreaterThan(65);
    expect(frontEnd.gpsdoModule.state.warmupDurationS).toBeUndefined();
  });

  it('modules follow the restored equipment, and settings changed on them reach it', () => {
    frontEnd.sync({ ...frontEnd.saveState });

    frontEnd.lnbModule.state.gain = 51 as never;

    expect(frontEnd.lnbModule.state).toBe(frontEnd.device.lnb.state);
    expect(frontEnd.state.lnb.gain).toBe(51);
    expect(frontEnd.device.pathState().lnb.gainDb).toBe(51);
  });
});
