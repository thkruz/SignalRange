import { Hpa } from '@klgs/equipment';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { vermontGroundStation } from '../../../../src/campaigns/nats/ground-stations';
import { formatWarmupTime } from '../../../../src/equipment/rf-front-end/hpa-module/hpa-texts';
import type { RFFrontEndCore, RFFrontEndState } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { Rng } from '../../../../src/simulation/rng';
import { FIXED_STEP_MS, SimClock } from '../../../../src/simulation/sim-clock';
import { TimeSkipController } from '../../../../src/simulation/time-skip-controller';

const MIN = 60_000;
const COLD = 5 * MIN;

/** The klgs amplifier on a clock the test sets */
class HpaWarmup {
  private nowMs = 0;
  private readonly hpa: Hpa;

  constructor(coldMs: number, isPowered: boolean) {
    const clock = { runMs: () => this.nowMs, nowMs: () => this.nowMs };
    this.hpa = new Hpa({ clock } as never, { ...Hpa.defaultState(), isPowered }, undefined, { warmup: { coldMs } });
  }

  setHeating(isOn: boolean, nowMs: number): void {
    this.nowMs = nowMs;
    this.hpa.setPower(isOn);
  }

  remainingMs(nowMs: number): number {
    this.nowMs = nowMs;

    return this.hpa.warmupRemainingMs;
  }
}

describe('amplifier warm-up time', () => {
  it('needs 5 minutes from cold and starts warm when authored powered', () => {
    const cold = new HpaWarmup(COLD, false);
    expect(cold.remainingMs(0)).toBe(COLD);
    cold.setHeating(true, 1000);
    expect(cold.remainingMs(1000)).toBe(COLD);
    expect(cold.remainingMs(1000 + COLD - 1)).toBe(1);
    expect(cold.remainingMs(1000 + COLD)).toBe(0);
    expect(new HpaWarmup(COLD, true).remainingMs(0)).toBe(0);
  });

  it.each([
    [0, 0],
    [4_999, 0],
    [5_000, 7_500],
    [20_000, 30_000],
    [199_999, 299_998.5],
    [200_000, COLD],
    [60 * MIN, COLD],
  ])('after %i ms off it needs %d ms', (offMs, expected) => {
    const warmup = new HpaWarmup(COLD, true);
    warmup.setHeating(false, 10_000);
    warmup.setHeating(true, 10_000 + offMs);
    expect(warmup.remainingMs(10_000 + offMs)).toBe(expected);
  });

  it('keeps what was still owed when power is lost while warming', () => {
    const warmup = new HpaWarmup(COLD, false);
    warmup.setHeating(true, 0);
    warmup.setHeating(false, 2 * MIN);
    warmup.setHeating(true, 2 * MIN + 1000);
    expect(warmup.remainingMs(2 * MIN + 1000)).toBe(3 * MIN);
    warmup.setHeating(false, 2 * MIN + 1000);
    warmup.setHeating(true, 2 * MIN + 21_000);
    expect(warmup.remainingMs(2 * MIN + 21_000)).toBe(3 * MIN + 30_000);
  });

  it('never shows 0:00 while time is left', () => {
    expect([272_000, 1, 0, 300_000].map(formatWarmupTime)).toEqual(['4:32', '0:01', '0:00', '5:00']);
  });
});

const authored = vermontGroundStation.rfFrontEnds[0] as RFFrontEndState;
const carrier = { ...vermontGroundStation.transmitters[0].modems[0] };

function build(hpa: object = {}, changes: object = {}): RFFrontEndCore {
  document.body.innerHTML = '<div id="fe"></div>';
  const frontEnd = createRFFrontEnd('fe', { ...authored, ...changes, hpa: { ...authored.hpa, ...hpa } } as Partial<RFFrontEndState>, 'standard');
  frontEnd.connectTransmitter({ state: { modems: [carrier] }, isModemInIntermittentDropout: () => false } as never);

  return frontEnd;
}

function run(frontEnd: RFFrontEndCore, seconds: number): void {
  for (let i = 0; i < Math.round((seconds * 1000) / FIXED_STEP_MS); i++) {
    SimClock.step();
    frontEnd.update();
  }
}

const COLD_HPA = { isPowered: false, isHpaEnabled: false, isHpaSwitchEnabled: false };
const powerOn = (frontEnd: RFFrontEndCore, isOn = true) => frontEnd.hpaModule.handlePowerToggle(isOn, () => undefined);

describe('amplifier warm-up in the Vermont front end', () => {
  beforeEach(() => {
    EventBus.destroy();
    TimeSkipController.destroy();
    SimClock.reset();
    Rng.setSeed(7);
  });

  afterEach(() => {
    TimeSkipController.destroy();
    EventBus.destroy();
    document.body.innerHTML = '';
  });

  it('makes no RF while warming, remembers enable and applies it at the end', () => {
    const frontEnd = build(COLD_HPA);
    const { hpaModule } = frontEnd;
    run(frontEnd, 0.1);
    expect(hpaModule.operatingState).toBe('off');

    powerOn(frontEnd);
    hpaModule.handleHpaToggle();
    run(frontEnd, 1);
    expect(hpaModule.operatingState).toBe('warming');
    expect(hpaModule.isEnableRequested).toBe(true);
    expect(hpaModule.state.isHpaEnabled).toBe(false);
    expect(hpaModule.outputSignals).toHaveLength(0);

    SimClock.advanceRun(298_000);
    run(frontEnd, 0.5);
    expect(hpaModule.state.isHpaEnabled).toBe(false);
    run(frontEnd, 1);
    expect(hpaModule.operatingState).toBe('transmit');
    expect(hpaModule.outputSignals.length).toBeGreaterThan(0);
    expect(hpaModule.isEnableRequested).toBe(false);
  });

  it('takes a remembered enable back on a second press', () => {
    const frontEnd = build(COLD_HPA);
    powerOn(frontEnd);
    frontEnd.hpaModule.handleHpaToggle();
    frontEnd.hpaModule.handleHpaToggle();
    SimClock.advanceRun(COLD);
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.operatingState).toBe('standby');
  });

  it('is ready at once from powered standby', () => {
    const frontEnd = build({ isHpaEnabled: false, isHpaSwitchEnabled: false });
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.operatingState).toBe('standby');
    expect(frontEnd.hpaModule.getNotReadyReason()).toBeNull();
    frontEnd.hpaModule.handleHpaToggle();
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.operatingState).toBe('transmit');
  });

  it('returns to transmit by itself after its converter supply was lost', () => {
    const frontEnd = build();
    run(frontEnd, 0.1);
    frontEnd.device.buc.state.isPowered = false;
    run(frontEnd, 10);
    expect(frontEnd.hpaModule.operatingState).toBe('off');
    frontEnd.device.buc.state.isPowered = true;
    run(frontEnd, 0.1);
    powerOn(frontEnd);
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.operatingState).toBe('warming');
    expect(frontEnd.hpaModule.warmupRemainingMs / 1000).toBeCloseTo(15.05, 0);
    run(frontEnd, 15.2);
    expect(frontEnd.hpaModule.operatingState).toBe('transmit');
  });

  it('goes on air at once after a break under 5 s', () => {
    const frontEnd = build();
    run(frontEnd, 0.1);
    powerOn(frontEnd, false);
    run(frontEnd, 4.5);
    powerOn(frontEnd);
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.operatingState).toBe('transmit');
  });

  it('continues a warm-up from a checkpoint with the enable remembered', () => {
    const frontEnd = build(COLD_HPA);
    powerOn(frontEnd);
    frontEnd.hpaModule.handleHpaToggle();
    run(frontEnd, 0.5);
    SimClock.advanceRun(2 * MIN);
    run(frontEnd, 0.1);
    const left = frontEnd.hpaModule.warmupRemainingMs;
    const save = JSON.parse(JSON.stringify(frontEnd.saveState)) as RFFrontEndState;

    EventBus.destroy();
    SimClock.reset();
    const restored = build(COLD_HPA);
    restored.sync(save);
    expect(restored.hpaModule.warmupRemainingMs).toBeCloseTo(left, 3);
    run(restored, 0.1);
    expect(restored.hpaModule.operatingState).toBe('warming');
    SimClock.advanceRun(left);
    run(restored, 0.1);
    expect(restored.hpaModule.operatingState).toBe('transmit');
  });

  it('loads a save from before the warm-up with a warm amplifier', () => {
    const save = JSON.parse(JSON.stringify(build().saveState)) as RFFrontEndState;
    delete save.deviceMemory?.hpa.warmup;
    const frontEnd = build(COLD_HPA);
    frontEnd.sync(save);
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.operatingState).toBe('transmit');
  });

  it('keeps a latched trip through a power cycle and does not remember an enable', () => {
    const frontEnd = build({ isAlcEnabled: false, isHpaEnabled: true, isHpaSwitchEnabled: true });
    run(frontEnd, 2);
    const { hpaModule } = frontEnd;
    expect(hpaModule.getNotReadyReason()).toContain('trip');

    powerOn(frontEnd, false);
    run(frontEnd, 60);
    powerOn(frontEnd);
    run(frontEnd, 1);
    expect(hpaModule.isWarming).toBe(true);
    hpaModule.handleHpaToggle();
    expect(hpaModule.isEnableRequested).toBe(false);

    run(frontEnd, 100);
    expect(hpaModule.isWarming).toBe(false);
    expect(hpaModule.state.isHpaEnabled).toBe(false);
    expect(hpaModule.getNotReadyReason()).toContain('trip');
  });

  it('has no warm-up without the setting', () => {
    const frontEnd = build(COLD_HPA, { hpaWarmupS: undefined });
    powerOn(frontEnd);
    frontEnd.hpaModule.handleHpaToggle();
    run(frontEnd, 0.1);
    expect(frontEnd.hpaModule.hasWarmup).toBe(false);
    expect(frontEnd.hpaModule.operatingState).toBe('transmit');
  });

  describe('LNB wait', () => {
    function cold() {
      const frontEnd = build();
      frontEnd.lnbModule.handlePowerToggle(false);
      frontEnd.lnbModule.handlePowerToggle(true);
      return frontEnd;
    }

    it('reaches the same noise temperature and reference lock as real waiting', () => {
      const waited = cold();
      const controller = TimeSkipController.getInstance();
      expect(controller.startLnbWait(waited.lnbModule)).toBe(true);
      for (let i = 1; i < 1000 && controller.step(i * controller.animationMs); i++) {
        // Drain bounded simulation batches.
      }
      expect(controller.isSkipping).toBe(false);
      expect(waited.lnbModule.isThermallyStable()).toBe(true);
      const elapsed = SimClock.runMs();
      expect(elapsed).toBeCloseTo(90_000, -2);
      EventBus.destroy();
      SimClock.reset();
      Rng.setSeed(7);
      const real = cold();
      run(real, elapsed / 1000);
      expect(waited.lnbModule.state.noiseTemperature).toBeCloseTo(real.lnbModule.state.noiseTemperature, 5);
      expect(waited.lnbModule.state.isExtRefLocked).toBe(real.lnbModule.state.isExtRefLocked);
    }, 20000);

    it('stops on the tick of an earlier dialog', () => {
      const frontEnd = cold();
      const controller = TimeSkipController.getInstance();
      SimClock.setTimeout(() => EventBus.getInstance().emit(Events.DIALOG_HISTORY_CHANGED), 2000);
      expect(controller.startLnbWait(frontEnd.lnbModule)).toBe(true);
      for (let i = 1; i < 1000 && controller.step(i * controller.animationMs); i++) {
        // Drain bounded simulation batches.
      }
      expect(SimClock.runMs()).toBeCloseTo(2000);
      expect(frontEnd.lnbModule.isThermallyStable()).toBe(false);
    });
  });

  describe('Wait Until Ready', () => {
    const warming = (): RFFrontEndCore => {
      const frontEnd = build(COLD_HPA);
      powerOn(frontEnd);
      frontEnd.hpaModule.handleHpaToggle();
      run(frontEnd, 0.1);

      return frontEnd;
    };

    it('leaves the equipment as real-time waiting does', () => {
      const observe = (frontEnd: RFFrontEndCore) => {
        const { hpa, buc, lnb, gpsdo } = frontEnd.state;

        return {
          state: frontEnd.hpaModule.operatingState,
          output: hpa.outputPower,
          temperature: hpa.temperature,
          buc: [buc.isExtRefLocked, buc.outputPower],
          isLnbLocked: lnb.isExtRefLocked,
          noiseK: lnb.noiseTemperature,
          gpsdo: [gpsdo.isLocked, gpsdo.warmupTimeRemaining],
          alarms: frontEnd.hpaModule.getAlarms(),
          runS: Math.round(SimClock.runMs() / 1000),
        };
      };
      const waited = warming();
      const controller = TimeSkipController.getInstance();
      expect(controller.startWarmupWait(waited.hpaModule, 'HPA warm-up')).toBe(true);
      for (let t = 100; controller.step(t); t += 100) run(waited, 0.1);
      expect(waited.hpaModule.warmupRemainingMs).toBe(0);
      run(waited, 5);
      const afterWait = observe(waited);

      EventBus.destroy();
      SimClock.reset();
      Rng.setSeed(7);
      const real = warming();
      run(real, 299.95 + 5);
      const afterReal = observe(real);

      expect(afterWait.state).toBe('transmit');
      expect(afterWait.temperature).toBeCloseTo(afterReal.temperature, 0);
      // The LNB noise figure settles by a fixed fraction per update, so it trails a skip by a few seconds
      expect(Math.abs(afterWait.noiseK - afterReal.noiseK)).toBeLessThan(0.5);
      const analog = { temperature: 0, output: 0, noiseK: 0 };
      expect({ ...afterWait, ...analog }).toEqual({ ...afterReal, ...analog });
      expect(afterWait.output).toBeCloseTo(afterReal.output, 1);
    });

    it('stops at ready and does not skip further', () => {
      const frontEnd = warming();
      const before = SimClock.runMs();
      const left = frontEnd.hpaModule.warmupRemainingMs;
      const controller = TimeSkipController.getInstance();
      controller.startWarmupWait(frontEnd.hpaModule, 'HPA warm-up');
      controller.step(60_000);
      expect(controller.isSkipping).toBe(false);
      expect(SimClock.runMs() - before).toBeCloseTo(left, 3);
      expect(controller.startWarmupWait(frontEnd.hpaModule, 'HPA warm-up')).toBe(false);
    });

    it('keeps the time already waited when canceled halfway', () => {
      const frontEnd = warming();
      const ended: unknown[] = [];
      EventBus.getInstance().on(Events.TIME_SKIP_ENDED, (data) => ended.push(data));
      const controller = TimeSkipController.getInstance();
      controller.startWarmupWait(frontEnd.hpaModule, 'HPA warm-up');
      controller.step(controller.animationMs / 2);
      controller.cancel();
      run(frontEnd, 0.1);
      expect(controller.isSkipping).toBe(false);
      expect(ended).toEqual([expect.objectContaining({ isCompleted: false })]);
      expect(frontEnd.hpaModule.operatingState).toBe('warming');
      expect(frontEnd.hpaModule.warmupRemainingMs).toBeLessThan(200_000);
      expect(frontEnd.hpaModule.warmupRemainingMs).toBeGreaterThan(100_000);
    });

    it('ends when the amplifier loses power', () => {
      const frontEnd = warming();
      const controller = TimeSkipController.getInstance();
      controller.startWarmupWait(frontEnd.hpaModule, 'HPA warm-up');
      controller.step(100);
      powerOn(frontEnd, false);
      expect(controller.step(200)).toBe(false);
      expect(controller.isSkipping).toBe(false);
    });
  });
});
