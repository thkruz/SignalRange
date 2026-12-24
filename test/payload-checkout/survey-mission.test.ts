import { readFileSync } from 'node:fs';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { downloadCommand, PAYLOAD_COMMANDS, PayloadCheckoutManager, type PayloadCheckoutState } from '@app/payload-checkout/payload-checkout-manager';
import { loadPayloadSession } from '@app/payload-checkout/payload-session-api';
import type { SurveyJudgement } from '@app/payload-checkout/survey';
import { surveyPenalty, surveyStep, WASTED_SHOT_PENALTY, WRONG_CALL_PENALTY } from '@app/payload-checkout/survey-desk';
import { ScenarioManager } from '@app/scenario-manager';
import { SimClock } from '@app/simulation/sim-clock';
import { geodetic } from '@klsat/craft';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nadirView } from './nadir-view';

/**
 * The real spacecraft and ground system through one pass, so the turn and the
 * window are both in it. The mission itself needs two (see the browser test).
 */
const scene = new Uint8Array(readFileSync('lib/klsat/assets/test-pattern.jpg'));
const river = new Uint8Array([...scene, 1, 2, 3]);
const tools = { load: loadPayloadSession, scene, loadGround: async () => [], camera: () => river, brightest: async () => 240 };
const START_MS = Date.UTC(2027, 4, 28, 18, 0, 45);
const OVERHEAD_MS = Date.UTC(2027, 4, 28, 18, 9, 0);
const reason = (judgement?: SurveyJudgement) => (judgement && 'reason' in judgement ? judgement.reason : 'ok');

async function open(state?: PayloadCheckoutState): Promise<PayloadCheckoutManager> {
  const manager = PayloadCheckoutManager.getInstance(tools);
  manager.restoreState(state);
  await manager.open();
  expect(manager.hasFailed).toBe(false);
  return manager;
}

async function until(manager: PayloadCheckoutManager, utcMs: number): Promise<void> {
  SimClock.skip(utcMs - (manager.view?.utcMs ?? 0));
  await vi.waitFor(
    () => {
      EventBus.getInstance().emit(Events.UPDATE, 16 as never);
      expect(manager.isCatchingUp).toBe(false);
    },
    { timeout: 60_000, interval: 1 }
  );
  await Promise.resolve();
}

describe('river survey', { timeout: 120_000 }, () => {
  beforeEach(() => {
    SimClock.reset(START_MS);
    const { latDeg, lonDeg } = geodetic(nadirView(OVERHEAD_MS).positionKm as never);
    vi.spyOn(ScenarioManager, 'getInstance').mockReturnValue({
      settings: {
        groundStations: [{ id: 'VT-01', name: 'Vermont Ground Station', location: { latitude: 44.5588, longitude: -72.5778, elevation: 210 } }],
        payloadCheckout: {
          groundStationId: 'VT-01',
          maskDeg: 5,
          leadInS: 900,
          hours: 3,
          seed: 7,
          survey: { reach: 'Test Reach', at: { latDeg, lonDeg }, flood: 0, windows: [{ opensAtMs: OVERHEAD_MS - 13_000, closesAtMs: OVERHEAD_MS + 13_000 }] },
        },
      },
    } as unknown as ScenarioManager);
  });

  afterEach(() => {
    PayloadCheckoutManager.destroy();
    vi.restoreAllMocks();
  });

  it('gives no clearance during the turn, then one picture that counts, across a checkpoint', async () => {
    let manager = await open();
    expect(manager.desk.state.pictures).toHaveLength(0);
    await until(manager, Date.UTC(2027, 4, 28, 18, 1, 25));
    expect(manager.view).toMatchObject({ isInContact: true, mode: 'NOMINAL', cover: 'CLOSED', pointing: { target: 'SUN' } });

    manager.send(PAYLOAD_COMMANDS.nadir);
    manager.send(PAYLOAD_COMMANDS.openCover);
    await until(manager, Date.UTC(2027, 4, 28, 18, 4, 0));
    // The command is done and the target set; the camera is not there yet
    expect(surveyStep('nadirSet')()).toBe(true);
    expect(manager.view?.pointing?.angleDeg).toBeGreaterThan(20);
    expect(reason(manager.survey?.clear())).toBe('still-turning');
    expect(surveyPenalty()).toBe(WRONG_CALL_PENALTY);
    const midTurn = JSON.stringify(manager.getState());

    // One way: shoot now. The exposure is spent, and there is no other window
    manager.send(PAYLOAD_COMMANDS.capture);
    await until(manager, Date.UTC(2027, 4, 28, 18, 4, 5));
    expect(manager.send(PAYLOAD_COMMANDS.capture)).toBe(false);
    expect(manager.survey?.wastedShots).toBe(1);
    expect(manager.survey?.isLost).toBe(true);
    expect(surveyPenalty()).toBe(WRONG_CALL_PENALTY + WASTED_SHOT_PENALTY);

    // The other way: wait for the camera and the window
    PayloadCheckoutManager.destroy();
    SimClock.reset(START_MS);
    SimClock.skip(Date.UTC(2027, 4, 28, 18, 4, 0) - START_MS);
    manager = await open(JSON.parse(midTurn));
    expect(surveyPenalty()).toBe(WRONG_CALL_PENALTY);
    await until(manager, OVERHEAD_MS - 40_000);
    expect(reason(manager.survey?.clear())).toBe('ok');
    await until(manager, OVERHEAD_MS);
    manager.send(PAYLOAD_COMMANDS.capture);
    await until(manager, OVERHEAD_MS + 3_000);
    expect(manager.survey?.wastedShots).toBe(0);
    expect(surveyStep('shotTaken')()).toBe(true);
    manager.send(PAYLOAD_COMMANDS.list);
    await until(manager, OVERHEAD_MS + 6_000);
    manager.send(downloadCommand(1));
    await until(manager, OVERHEAD_MS + 20_000);
    expect(surveyStep('retrieved')()).toBe(true);
    expect(manager.picture(1)).toEqual(river);
    expect(reason(manager.survey?.fileBeforeCrest(1))).toBe('ok');
    expect(surveyStep('filed')()).toBe(true);

    // A river picture is not the scene, so the save must hold it, but only once
    const done = JSON.stringify(manager.getState());
    const once = Math.ceil((river.length * 4) / 3);
    expect(done.length).toBeGreaterThan(once);
    expect(done.length).toBeLessThan(2 * once + 250_000);
    PayloadCheckoutManager.destroy();
    manager = await open(JSON.parse(done));
    expect(manager.picture(1)).toEqual(river);
    expect(surveyStep('filed')()).toBe(true);
    expect(manager.send(PAYLOAD_COMMANDS.capture)).toBe(false);
  });
});
