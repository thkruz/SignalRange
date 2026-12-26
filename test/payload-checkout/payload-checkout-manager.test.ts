import { readFileSync } from 'node:fs';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { checkoutPenalty, checkoutStep, WRONG_FILING_PENALTY } from '@app/payload-checkout/checkout-desk';
import { downloadCommand, PAYLOAD_COMMANDS, PayloadCheckoutManager, type PayloadCheckoutState } from '@app/payload-checkout/payload-checkout-manager';
import { loadPayloadSession } from '@app/payload-checkout/payload-session-api';
import { ScenarioManager } from '@app/scenario-manager';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scene = new Uint8Array(readFileSync('lib/klsat/assets/test-pattern.jpg'));
const tools = { load: loadPayloadSession, scene, brightest: async (jpeg: Uint8Array) => (jpeg.length === scene.length ? 255 : 1) };
/** Just after the 02:16 pass over Vermont. The next rise is at 03:55:24. */
const START_MS = Date.UTC(2026, 11, 21, 2, 27, 0);
const NEXT_RISE_S = 5310;

async function open(state?: PayloadCheckoutState): Promise<PayloadCheckoutManager> {
  const manager = PayloadCheckoutManager.getInstance(tools);
  manager.restoreState(state);
  await manager.open();
  expect(manager.hasFailed).toBe(false);
  await Promise.resolve();
  return manager;
}

/** Moves the clock and lets the manager follow, as frames would. */
async function pass(manager: PayloadCheckoutManager, seconds: number): Promise<void> {
  SimClock.skip(seconds * 1000);
  await vi.waitFor(
    () => {
      EventBus.getInstance().emit(Events.UPDATE, 16 as never);
      expect(manager.isCatchingUp).toBe(false);
    },
    { timeout: 60_000, interval: 1 }
  );
  await Promise.resolve();
}

/** The reading just before a picture was taken. */
function readingFor(manager: PayloadCheckoutManager, imageId: number): number {
  const { pictures, coverReadings } = manager.desk.state;
  const at = pictures.find((p) => p.imageId === imageId)?.capturedAtMs ?? 0;
  return coverReadings.filter((r) => r.atMs <= at).at(-1)?.atMs ?? 0;
}

describe('payload checkout manager', { timeout: 120_000 }, () => {
  beforeEach(() => {
    SimClock.reset(START_MS);
    vi.spyOn(ScenarioManager, 'getInstance').mockReturnValue({
      settings: {
        groundStations: [{ id: 'VT-01', name: 'Vermont Ground Station', location: { latitude: 44.5588, longitude: -72.5778, elevation: 210 } }],
        payloadCheckout: { groundStationId: 'VT-01', maskDeg: 5, leadInS: 100, hours: 6, seed: 7 },
      },
    } as unknown as ScenarioManager);
  });

  afterEach(() => {
    PayloadCheckoutManager.destroy();
    vi.restoreAllMocks();
  });

  it('starts after a pass with a black picture on the ground and the cover readings around it', async () => {
    const manager = await open();
    const { pictures, captures, coverReadings } = manager.desk.state;
    expect(pictures).toHaveLength(1);
    expect(captures).toHaveLength(1);
    expect(new Set(coverReadings.map((r) => r.cover))).toEqual(new Set(['OPEN', 'CLOSED']));
    expect(manager.view).toMatchObject({ isInContact: false, utcMs: START_MS, nextPass: { kind: 'rise' } });
    expect(checkoutStep('blackFrameVerified')()).toBe(true);
    expect(checkoutStep('darkReferenceFiled')()).toBe(false);
    expect(manager.send(PAYLOAD_COMMANDS.openCover)).toBe(false);
  });

  it('can be finished on the next pass, across a checkpoint', async () => {
    let manager = await open();
    const [black] = manager.desk.state.pictures;
    const reading = readingFor(manager, black.imageId);
    expect(manager.label({ imageId: black.imageId, label: 'missing-data', citedReadingAtMs: reading })).toEqual({ ok: false, reason: 'picture-is-complete' });
    expect(manager.label({ imageId: black.imageId, label: 'dark-reference', citedReadingAtMs: reading })).toEqual({ ok: true });
    expect(checkoutPenalty()).toBe(WRONG_FILING_PENALTY);

    await pass(manager, NEXT_RISE_S + 20);
    expect(manager.view?.isInContact).toBe(true);
    expect(manager.view?.cover).toBe('CLOSED');

    const state = JSON.parse(JSON.stringify(manager.getState()));
    PayloadCheckoutManager.destroy();
    expect(checkoutStep('darkReferenceFiled')()).toBe(false);
    manager = await open(state);
    expect(checkoutStep('darkReferenceFiled')()).toBe(true);
    expect(checkoutPenalty()).toBe(WRONG_FILING_PENALTY);
    await pass(manager, 5);

    expect(manager.send(PAYLOAD_COMMANDS.openCover)).toBe(true);
    await pass(manager, 3);
    expect(checkoutStep('coverOpenConfirmed')()).toBe(true);
    expect(manager.send(PAYLOAD_COMMANDS.capture)).toBe(true);
    await pass(manager, 3);
    expect(checkoutStep('secondCaptureCompleted')()).toBe(true);
    const second = manager.desk.state.captures.at(-1)?.imageId ?? 0;
    expect(second).not.toBe(black.imageId);
    // Telemetry on both sides of the capture, without the wait for the next timed reading
    const taken = manager.desk.state.captures.at(-1)?.completedAtMs ?? 0;
    expect(manager.desk.state.coverReadings.some((r) => r.atMs > taken && r.atMs <= taken + 1100)).toBe(true);
    expect(manager.approve(second)).toEqual({ ok: false, reason: 'picture-not-verified' });
    manager.send(PAYLOAD_COMMANDS.list);
    await pass(manager, 3);
    manager.send(downloadCommand(second));
    await pass(manager, 10);
    expect(checkoutStep('patternRetrieved')()).toBe(true);
    expect(manager.approve(second)).toEqual({ ok: true });
    expect(checkoutStep('approved')()).toBe(true);
  });

  it('keeps the saved mission when a checkpoint is taken before the session runs', async () => {
    const state = (await open()).getState();
    PayloadCheckoutManager.destroy();
    const manager = PayloadCheckoutManager.getInstance(tools);
    manager.restoreState(state);
    expect(manager.getState()).toBe(state);
  });

  it('says so when the spacecraft cannot be loaded', async () => {
    const manager = PayloadCheckoutManager.getInstance({ ...tools, load: () => Promise.reject(new Error('offline')) });
    await manager.open();
    expect(manager.hasFailed).toBe(true);
    expect(manager.view).toBeNull();
  });

  it('shows no console when the shift before could not finish', async () => {
    const load = async () => {
      const openSession = await loadPayloadSession();
      return async (options: Parameters<typeof openSession>[0]) => {
        const session = await openSession(options);
        session.runUntil = () => false;
        return session;
      };
    };
    const manager = PayloadCheckoutManager.getInstance({ ...tools, load });
    await manager.open();
    expect(manager.hasFailed).toBe(true);
    expect(manager.view).toBeNull();
  });

  it('keeps the new session when the player leaves and comes back while it loads', async () => {
    let release = (): void => undefined;
    const isReleased = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load = vi.fn(async () => {
      await isReleased;
      return loadPayloadSession();
    });
    const old = PayloadCheckoutManager.getInstance({ ...tools, load });
    const oldOpening = old.open();
    await vi.waitFor(() => expect(load).toHaveBeenCalled());
    PayloadCheckoutManager.destroy();
    const opening = open();
    release();
    const manager = await opening;
    await oldOpening;
    expect(old.isDestroyed).toBe(true);
    expect(old.view).toBeNull();
    expect(manager.isDestroyed).toBe(false);
    expect(manager.picture(1)).not.toBeNull();
  });

  it('tries again when a picture cannot be decoded', async () => {
    let calls = 0;
    const brightest = () => (++calls === 1 ? Promise.reject(new Error('busy')) : Promise.resolve(1));
    const manager = PayloadCheckoutManager.getInstance({ ...tools, brightest });
    await manager.open();
    await pass(manager, 2);
    await vi.waitFor(() => expect(manager.desk.state.pictures).toHaveLength(1));
    expect(manager.isUnreadable(1)).toBe(false);
  });
});
