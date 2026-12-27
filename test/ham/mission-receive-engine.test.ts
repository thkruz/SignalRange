/**
 * @file mission-receive-engine - a mission that states a radio scene is received by the simulated RTL-SDR: levels, objective
 * conditions, a stopped receiver, and the checkpoint. The radio's blocks and the DSP are the real ones, with no clock.
 */
import { hamTechS01Data } from '@app/campaigns/ham-sdr/tech/s01-first-signal';
import { S01_SCENE } from '@app/campaigns/ham-sdr/tech/s01-station';
import { type EngineReading, readingFromChannel, snrFromLevels } from '@app/ham/engine-reading';
import { evaluateWith, heardNow, receiverReads, signalVisible } from '@app/ham/ham-conditions';
import type { HamStationConfig } from '@app/ham/ham-station-config';
import { HamStationManager } from '@app/ham/ham-station-manager';
import type { RadioSettings } from '@app/ham/ham-types';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { engineReceiver, loadEngineReceiver } from './helpers/engine-receiver';
import { type Harness, harness } from './manager/harness';

const SIM = { seed: 101, scene: S01_SCENE };
const USB = { type: 'connect', a: { deviceId: 'sdr', portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb1' } } as const;

const config = (): HamStationConfig => structuredClone(hamTechS01Data.settings.hamStation) as HamStationConfig;
const set = (h: Harness, patch: Partial<RadioSettings>) => h.actOk({ type: 'radio.set', deviceId: 'sdr', patch });
const read = (h: Harness): EngineReading => h.m.receiveEngineReading('sdr') as EngineReading;

function bench(seated: boolean): Harness {
  const h = harness(config());
  h.m.setReceiveEngine(engineReceiver(h.m, SIM));
  if (seated) h.actOk({ type: 'seat', connectionId: 'sdr-sma' });
  h.actOk(USB);
  set(h, { vfoMHz: 146.55, filterHz: 15000 });
  h.advance(1);

  return h;
}

beforeAll(loadEngineReceiver, 60_000);
afterEach(() => HamStationManager.destroy());

describe('a mission received by the simulated radio', { timeout: 60_000 }, () => {
  it('measures the levels ham-tech-s01 is built on', () => {
    const loose = bench(false);
    expect(read(loose).snrDb).toBeGreaterThan(4);
    expect(read(loose).snrDb).toBeLessThan(8);
    const seated = bench(true);
    expect(read(seated).snrDb).toBeGreaterThan(16);
    expect(read(seated).snrDb).toBeLessThan(20);
    expect(read(seated)).toMatchObject({ tunedHz: 146_550_000, gainDb: 29.7, demodulated: true, overloaded: false });
    // Squelch 10 stays closed on it, and opens at 0
    expect(read(seated).squelchOpen).toBe(false);
    set(seated, { squelch: 0 });
    expect(read(seated).squelchOpen).toBe(true);
  });

  it('gives the same reading on every run', () => {
    expect(read(bench(true))).toEqual(read(bench(true)));
  });

  it('feeds the objective conditions', () => {
    const visible = signalVisible('training', 'sdr', 10, 'Visible');
    const reads = receiverReads('sdr', (r) => r.tunedHz === 146_550_000 && (r.snrDb ?? 0) >= 10 && !r.overloaded, 'Clean signal');
    const loose = bench(false);
    expect(evaluateWith(visible, loose.m)).toBe(false);
    expect(evaluateWith(reads, loose.m)).toBe(false);
    const seated = bench(true);
    expect(evaluateWith(visible, seated.m)).toBe(true);
    expect(evaluateWith(reads, seated.m)).toBe(true);
    set(seated, { rfGainDb: 0 });
    seated.advance(1);
    expect(evaluateWith(reads, seated.m)).toBe(false);
  });

  it('hears nothing while the receiver is stopped', () => {
    const h = bench(true);
    set(h, { squelch: 0, volume: 8 });
    h.advance(3);
    expect(evaluateWith(heardNow('training', 0.5, { deviceId: 'sdr' }, 'Heard now'), h.m)).toBe(true);
    h.m.setReceiveEngine(() => null);
    h.advance(1);
    expect(evaluateWith(heardNow('training', 0.5, { deviceId: 'sdr' }, 'Heard now'), h.m)).toBe(false);
    expect(evaluateWith(signalVisible('training', 'sdr', 10, 'Visible'), h.m)).toBe(false);
    expect(
      evaluateWith(
        receiverReads('sdr', () => true, 'Runs'),
        h.m
      )
    ).toBe(false);
  });

  it('receives the same after a checkpoint', () => {
    const h = bench(true);
    set(h, { rfGainDb: 20, filterHz: 25000 });
    h.advance(2);
    const before = read(h);
    const saved = JSON.parse(JSON.stringify(h.m.getState()));
    HamStationManager.destroy();

    const again = harness(config());
    again.m.setReceiveEngine(engineReceiver(again.m, SIM));
    expect(again.m.receiveEngineReading('sdr')).toBeNull();
    expect(again.m.restoreState(saved)).toBe(true);
    expect(read(again)).toEqual(before);
    expect(before.gainDb).toBe(19.7);
  });
});

describe('engine reading', () => {
  it('takes the noise out of the level', () => {
    expect(snrFromLevels(-50, -60)).toBeCloseTo(9.54, 2);
    expect(snrFromLevels(-60, -60)).toBe(-20);
  });

  it('reports no level for a channel that is not running, and overload at the converter limits', () => {
    const off = readingFromChannel({ tunedHz: 1, gainDb: null, channel: null, fullScaleFraction: null });
    expect(off).toMatchObject({ snrDb: null, demodulated: false, squelchOpen: false, overloaded: false });
    expect(readingFromChannel({ tunedHz: 1, gainDb: null, channel: null, fullScaleFraction: 0.01 }).overloaded).toBe(true);
  });
});
