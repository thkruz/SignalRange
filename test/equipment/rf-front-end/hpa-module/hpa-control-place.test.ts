import type { Milliseconds } from 'ootk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RFFrontEndCore, RFFrontEndState } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { FIXED_STEP_MS, SimClock } from '../../../../src/simulation/sim-clock';

function build(state?: Partial<RFFrontEndState>): RFFrontEndCore {
  document.body.innerHTML = '<div id="test-root"></div>';
  EventBus.getInstance().clear(Events.UPDATE);
  return createRFFrontEnd('test-root', state);
}

const saved = (frontEnd: RFFrontEndCore): RFFrontEndState => JSON.parse(JSON.stringify(frontEnd.saveState));

let frontEnd: RFFrontEndCore;
const hpa = () => frontEnd.hpaModule;
const setPower = (isOn: boolean) => hpa().handlePowerToggle(isOn, vi.fn());

beforeEach(() => {
  SimClock.reset();
  frontEnd = build();
  frontEnd.bucModule.state.isPowered = true;
  setPower(false);
});

afterEach(() => {
  EventBus.getInstance().clear(Events.UPDATE);
  document.body.innerHTML = '';
});

describe('HPA power right after the up-converter', () => {
  const setBuc = (isOn: boolean) => frontEnd.bucModule.handlePowerToggle(isOn, vi.fn());

  beforeEach(() => {
    setBuc(false);
    frontEnd.update();
  });

  it('is not lost when no step has run in between: the switch stays on and the next step switches the amplifier on', () => {
    setBuc(true);
    setPower(true);
    expect(hpa().isPowerSwitchOn).toBe(true);
    frontEnd.update();
    expect(hpa().state.isPowered).toBe(true);
    expect(hpa().isPowerSwitchOn).toBe(true);
  });

  it('is taken back with the switch, or when the up-converter goes off again', () => {
    setBuc(true);
    setPower(true);
    setPower(false);
    frontEnd.update();
    expect(hpa().state.isPowered).toBe(false);

    setBuc(false);
    frontEnd.update();
    setBuc(true);
    setPower(true);
    setBuc(false);
    frontEnd.update();
    expect(hpa().isPowerSwitchOn).toBe(false);
  });

  it('is still refused with the up-converter off', () => {
    setPower(true);
    expect(hpa().isPowerSwitchOn).toBe(false);
    frontEnd.update();
    expect(hpa().state.isPowered).toBe(false);
  });
});

describe('HPA control place', () => {
  it('starts in Remote, where the console works as before', () => {
    expect(hpa().isLocal).toBe(false);
    expect(hpa().getControlBlockReason()).toBeNull();

    setPower(true);
    hpa().handleHpaToggle();
    expect(hpa().state).toMatchObject({ isPowered: true, isHpaEnabled: true });
  });

  it('in Local refuses power on and enable until it is back in Remote', () => {
    hpa().handleControlPlaceChange(true);
    const answer = vi.fn();
    hpa().handlePowerToggle(true, answer);
    expect(hpa().state.isPowered).toBe(false);
    expect(answer).toHaveBeenCalledWith(hpa().state);
    expect(hpa().getEnableBlockReason()).toBe('HPA is in Local at the rack');

    hpa().handleControlPlaceChange(false);
    setPower(true);
    expect(hpa().state.isPowered).toBe(true);

    hpa().handleControlPlaceChange(true);
    hpa().handleHpaToggle();
    expect(hpa().state.isHpaEnabled).toBe(false);
  });

  it('in Local keeps running as it was and refuses off, back-off and ALC', () => {
    setPower(true);
    hpa().handleHpaToggle();
    const { backOff } = hpa().state;
    const { isAlcEnabled } = hpa();
    hpa().handleControlPlaceChange(true);

    setPower(false);
    hpa().handleHpaToggle();
    hpa().handleBackOffChange(backOff + 3);
    hpa().handleAlcToggle(!isAlcEnabled);

    expect(hpa().state).toMatchObject({ isPowered: true, isHpaEnabled: true, backOff });
    expect(hpa().isAlcEnabled).toBe(isAlcEnabled);
  });

  it('still loses power with the BUC: that is wiring, not a command', () => {
    setPower(true);
    hpa().handleControlPlaceChange(true);
    frontEnd.bucModule.state.isPowered = false;
    EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS as Milliseconds);
    frontEnd.beforeStep();

    expect(hpa().state.isPowered).toBe(false);
  });

  it('logs a change once', () => {
    const logged = vi.fn();
    EventBus.getInstance().on(Events.EQUIPMENT_ACTION, logged);
    hpa().handleControlPlaceChange(true);
    hpa().handleControlPlaceChange(true);

    expect(logged.mock.calls.map(([data]) => data.message)).toEqual(['HPA control set to LOCAL at the rack']);
  });
});

describe('HPA control place in saves', () => {
  it.each([true, false])('a checkpoint with isHpaLocal %s loads over the opposite', (isHpaLocal) => {
    frontEnd.isHpaLocal = isHpaLocal;
    const save = saved(frontEnd);
    frontEnd = build({ isHpaLocal: !isHpaLocal });
    frontEnd.sync(save);

    expect(hpa().isLocal).toBe(isHpaLocal);
  });

  it('a checkpoint from before the field loads as Remote', () => {
    const { isHpaLocal, ...old } = saved(frontEnd);
    frontEnd = build({ isHpaLocal: true });
    frontEnd.sync(old);

    expect(isHpaLocal).toBe(false);
    expect(hpa().isLocal).toBe(false);
  });

  it('a mission can start in Local, and setting one module leaves it there', () => {
    frontEnd = build({ isHpaLocal: true });
    frontEnd.sync({ hpa: { ...hpa().state, backOff: 4 as never } });

    expect(hpa().isLocal).toBe(true);
  });
});
