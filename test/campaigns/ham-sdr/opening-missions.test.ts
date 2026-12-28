import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { hamTechScenarios } from '../../../src/campaigns/ham-sdr/tech';
import { OPENING_QUIZ_ITEMS } from '../../../src/campaigns/ham-sdr/tech/o02-03-helpers';
import { hamSdrO02Data, O02_DIPOLE_CONNECTION, O02_SCENE, O02_WEAK_MHZ } from '../../../src/campaigns/ham-sdr/tech/o02-too-much-of-a-good-thing';
import {
  hamSdrO03Data,
  O03_AWAY_HZ,
  O03_CLUB_HZ,
  O03_LINE_A_HZ,
  O03_LINE_B_HZ,
  O03_SCENE,
  O03_TERMINATION_CONNECTION,
} from '../../../src/campaigns/ham-sdr/tech/o03-real-or-radio';
import {
  hamSdrO04Data,
  O04_ANTENNA_CONNECTION,
  O04_HIGH_HZ,
  O04_LOW_HZ,
  O04_MIDDLE_HZ,
  O04_SCENE,
  O04_USB_CONNECTION,
} from '../../../src/campaigns/ham-sdr/tech/o04-the-second-receiver';
import { hamSdrO05Data, O05_HIGH_HZ, O05_LOW_HZ, O05_SCENE, O05_SEED, O05_TOLERANCE_PPM } from '../../../src/campaigns/ham-sdr/tech/o05-how-far-off';
import { hamSdrO06Data, O06_ARM_CM, O06_BEACON_HZ, O06_LEVEL_SNR_DB, O06_SHORT_M } from '../../../src/campaigns/ham-sdr/tech/o06-length-direction-place';
import { evaluateWith } from '../../../src/ham/ham-conditions';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { ABOVE_NOISE } from '../../../src/ham/station/station-record';
import type { ScenarioData } from '../../../src/ScenarioData';
import { isScenarioLocked } from '../../../src/scenario-manager';
import { wideSpans } from '../../../src/sdr/engine/engine-math';
import { SimulatedRtlsdrSource } from '../../../src/sdr/engine/sim/simulated-rtlsdr';
import { engineReceiver, loadEngineReceiver } from '../../ham/helpers/engine-receiver';
import { harness } from '../../ham/manager/harness';
import { practical, quizIds } from '../ham-tech/solve-utils-a';

afterEach(() => HamStationManager.destroy());
beforeAll(loadEngineReceiver, 60_000);

function bench(data: ScenarioData) {
  const config = structuredClone(data.settings.hamStation) as NonNullable<typeof data.settings.hamStation>;
  const h = harness(config);
  const sim = data.settings.hamSimulatedRadio as { seed: number; scene: typeof O02_SCENE };
  h.m.setReceiveEngine(engineReceiver(h.m, sim));
  const met = (id: string) => practical(data, id).map((c) => evaluateWith(c, h.m));
  const tune = (hz: number, deviceId = 'sdr') => {
    h.actOk({ type: 'radio.set', deviceId, patch: { vfoMHz: hz / 1e6 } });
    h.advance(2);
  };
  const read = (deviceId = 'sdr') => h.m.receiveEngineReading(deviceId) as NonNullable<ReturnType<typeof h.m.receiveEngineReading>>;

  // The game latches a row once it has read true, so the marks can be visited one at a time
  const seen = new Set<string>();
  const look = (id: string) => {
    for (const [i, v] of met(id).entries()) if (v) seen.add(`${id}:${i}`);
  };
  const done = (id: string) => practical(data, id).every((_, i) => seen.has(`${id}:${i}`));

  return { ...h, met, tune, read, look, done, ok: (id: string) => met(id).every(Boolean) };
}

const plug = (deviceId: string, portId: string) => ({ deviceId, portId });

describe('the opening missions', { timeout: 120_000 }, () => {
  it.each([
    ['O02', hamSdrO02Data],
    ['O03', hamSdrO03Data],
    ['O04', hamSdrO04Data],
    ['O05', hamSdrO05Data],
    ['O06', hamSdrO06Data],
  ] as const)('%s asks 10 pool questions and 2 applied, each once', (prefix, data) => {
    const ids = quizIds(data);
    expect([...ids].sort()).toEqual(
      OPENING_QUIZ_ITEMS.map((i) => i.localId)
        .filter((id) => id.startsWith(prefix))
        .sort()
    );
    expect(ids.filter((id) => id.includes('-Q'))).toHaveLength(10);
    expect(ids.filter((id) => id.includes('-A'))).toHaveLength(2);
    const pool = OPENING_QUIZ_ITEMS.map((i) => i.officialId).filter(Boolean);
    expect(new Set(pool).size).toBe(pool.length);
  });

  it('O2 is solved by moving to the dipole and backing the gain off', () => {
    const h = bench(hamSdrO02Data);
    h.advance(2);
    expect(h.ok('find-college-station')).toBe(false);
    h.tune(O02_WEAK_MHZ * 1e6);
    expect(h.ok('find-college-station')).toBe(false);
    h.actOk({ type: 'worksheet.answer', id: 'o02-band', values: { filter: '200 kHz' } });
    expect(h.ok('find-college-station')).toBe(true);
    expect(h.ok('turn-it-up')).toBe(false);

    const gain = (db: number) => {
      h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { rfGainDb: db } });
      h.advance(2);
    };

    // The vertical never gets there, at any gain
    for (const db of [19.7, 29.7, 32.8, 40.2, 49.6]) {
      gain(db);
      expect(h.read().snrDb ?? 0, `vertical ${db}`).toBeLessThan(10);
    }
    expect(practical(hamSdrO02Data, 'turn-it-up').map((c) => evaluateWith(c, h.m))).toEqual([true, false]);
    h.actOk({ type: 'worksheet.answer', id: 'o02-floor', values: { floor: 'The noise floor jumped, the overload warning showed, and the station was still not clear' } });
    expect(h.ok('turn-it-up')).toBe(true);
    expect(h.met('move-to-dipole')).toEqual([false, false]);

    h.actOk({ type: 'disconnect', connectionId: 'sdr-feed' });
    const c = h.actOk({ type: 'connect', a: plug('sdr-coax', 'b'), b: plug('sdr-dipole', 'in') });
    expect(c.data?.connectionId).toBe(O02_DIPOLE_CONNECTION);
    h.advance(2);
    expect(h.ok('move-to-dipole')).toBe(true);

    // Still at the top gain: overloaded, so the last objective is not met
    expect(practical(hamSdrO02Data, 'set-the-gain').map((x) => evaluateWith(x, h.m))[0]).toBe(false);
    for (const [db, good] of [
      [12.5, false],
      [19.7, false],
      [25.4, true],
      [28.0, true],
      [29.7, true],
      [32.8, false],
      [40.2, false],
    ] as const) {
      gain(db);
      expect(evaluateWith(practical(hamSdrO02Data, 'set-the-gain')[0], h.m), `dipole ${db}`).toBe(good);
    }
    gain(28);
    h.actOk({ type: 'worksheet.answer', id: 'o02-gain', values: { rule: 'Enough to see the station clearly above the noise, and less than what overloads the receiver' } });
    expect(h.ok('set-the-gain')).toBe(true);
  });

  it('O3 is solved with the termination and a retune', () => {
    const h = bench(hamSdrO03Data);
    h.advance(2);
    expect(h.met('read-the-marks')).toEqual([false, false, false]);
    for (const hz of [O03_CLUB_HZ, O03_LINE_B_HZ, O03_LINE_A_HZ]) {
      h.tune(hz);
      h.look('read-the-marks');
    }
    expect(h.done('read-the-marks')).toBe(true);

    h.tune(O03_CLUB_HZ);
    expect(h.met('take-the-antenna-off')).toEqual([false, false, false]);
    h.actOk({ type: 'disconnect', connectionId: 'sdr-sma' });
    const c = h.actOk({ type: 'connect', a: plug('sdr', 'ant'), b: plug('term', 'in') });
    expect(c.data?.connectionId).toBe(O03_TERMINATION_CONNECTION);
    h.advance(2);
    expect(h.ok('take-the-antenna-off')).toBe(true);

    for (const hz of [O03_LINE_B_HZ, O03_LINE_A_HZ]) {
      h.tune(hz);
      h.look('check-the-lines');
    }
    expect(h.done('check-the-lines')).toBe(true);
    h.tune(O03_AWAY_HZ);
    expect(h.ok('move-the-receiver')).toBe(true);

    expect(h.met('refit-and-sort')).toEqual([false, false, false]);
    h.actOk({ type: 'disconnect', connectionId: O03_TERMINATION_CONNECTION });
    h.actOk({ type: 'connect', a: plug('sdr', 'ant'), b: plug('sdr-adapter', 'a') });
    h.tune(O03_CLUB_HZ);
    h.actOk({
      type: 'worksheet.answer',
      id: 'o03-sort',
      values: { m445503: 'Made by the receiver', center: 'Made by the receiver', m446100: 'On the air', m446400: 'Made by the receiver' },
    });
    expect(h.ok('refit-and-sort')).toBe(true);
  });

  it('O3 negative: calling a receiver line a station is not accepted', () => {
    const h = bench(hamSdrO03Data);
    h.actOk({
      type: 'worksheet.answer',
      id: 'o03-sort',
      values: { m445503: 'On the air', center: 'Made by the receiver', m446100: 'On the air', m446400: 'Made by the receiver' },
    });
    expect(h.m.events('worksheet:o03-sort:wrong')).toHaveLength(1);
  });

  it('O4 is solved by powering the second receiver, moving the antenna and setting its two gains', () => {
    const h = bench(hamSdrO04Data);
    h.advance(2);
    expect(h.ok('one-station-at-a-time')).toBe(true);
    expect(h.met('power-the-second-receiver')).toEqual([false, false]);
    h.actOk({ type: 'connect', a: plug('usb', 'a'), b: plug('laptop', 'usb2') });
    expect(h.actOk({ type: 'connect', a: plug('usb', 'b'), b: plug('wide', 'usb') }).data?.connectionId).toBe(O04_USB_CONNECTION);
    expect(h.ok('power-the-second-receiver')).toBe(true);

    h.actOk({ type: 'worksheet.answer', id: 'o04-tag', values: { limit: 5, handheld: 32, rule: 'An antenna, and never a transmitter' } });
    expect(h.ok('read-the-tag')).toBe(false);
    h.actOk({ type: 'worksheet.answer', id: 'o04-tag', values: { limit: -5, handheld: 42, rule: 'An antenna, and never a transmitter' } });
    expect(h.ok('read-the-tag')).toBe(true);

    expect(h.met('move-the-antenna')).toEqual([false, false]);
    h.actOk({ type: 'disconnect', connectionId: 'sdr-sma' });
    expect(h.actOk({ type: 'connect', a: plug('sdr-adapter', 'a'), b: plug('wide', 'ant') }).data?.connectionId).toBe(O04_ANTENNA_CONNECTION);
    h.advance(2);
    for (const [lnaDb, vgaDb, good] of [
      [0, 0, false],
      [0, 62, false],
      [40, 0, false],
      [16, 16, false],
      [32, 30, true],
      [40, 16, true],
      [40, 30, true],
      [40, 62, false],
    ] as const) {
      h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { lnaDb, vgaDb } });
      expect(h.met('move-the-antenna')[1], `LNA ${lnaDb}, VGA ${vgaDb}`).toBe(good);
    }
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { lnaDb: 32, vgaDb: 30 } });
    expect(h.ok('move-the-antenna')).toBe(true);

    expect(h.met('look-around')).toEqual([false, false]);
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { spanHz: 3_360_000 } });
    h.actOk({
      type: 'worksheet.answer',
      id: 'o04-compare',
      values: {
        usb: 1,
        wide: 3,
        'narrow-job': 'The USB SDR: it hears one station just as well, with one gain to set',
        'wide-job': 'The wideband receiver, with its view set to show all three at once',
      },
    });
    expect(h.ok('look-around')).toBe(true);
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { squelch: 2 } });
    h.tune(162550000, 'wide');
    h.look('find-activity');
    h.advance(1);
    h.look('find-activity');
    expect(h.met('find-activity')[0], JSON.stringify(h.read('wide'))).toBe(true);
    for (const hz of [O04_LOW_HZ, O04_HIGH_HZ]) {
      h.tune(hz, 'wide');
      expect(h.read('wide').snrDb ?? 0, String(hz)).toBeGreaterThan(18);
    }
    h.tune(O04_LOW_HZ, 'wide');
    h.actOk({ type: 'radio.store', deviceId: 'wide', slot: 0, name: 'Club' });
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { vfoMHz: 462.5625, filterHz: 12500 } });
    h.actOk({ type: 'radio.store', deviceId: 'wide', slot: 1, name: 'Crew' });
    expect(h.read('wide').squelchOpen).toBe(false);
    h.actOk({ type: 'radio.scan', deviceId: 'wide', on: true });
    for (let i = 0; i < 20; i++) {
      h.advance(1);
      h.look('find-activity');
    }
    h.actOk({ type: 'worksheet.answer', id: 'o04-log', values: { ridge: 'Weather radio', trail: 'FRS channel 1', club: '2 meter repeater output' } });
    h.look('find-activity');
    expect(h.done('find-activity')).toBe(true);
    h.actOk({ type: 'radio.scan', deviceId: 'wide', on: false });
    expect(h.m.radio('wide')?.scanSinceS).toBeUndefined();
  });

  it('O4 rejects silent audio and a different filter even with an open squelch', () => {
    const h = bench(hamSdrO04Data);
    let audioOn = false;
    h.m.setReceiveEngine(() => ({
      radio: 'hackrf',
      gainDb: null,
      levelDbfs: -40,
      noiseDbfs: -60,
      fullScaleFraction: 0,
      overloaded: false,
      tunedHz: 162550000,
      snrDb: 20,
      demodulated: true,
      squelchOpen: true,
      audioOn,
    }));
    h.actOk({ type: 'connect', a: plug('usb', 'a'), b: plug('laptop', 'usb2') });
    h.actOk({ type: 'connect', a: plug('wide', 'usb'), b: plug('usb', 'b') });
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { vfoMHz: 162.55, squelch: 2, filterHz: 15000 } });
    const listen = () => {
      h.met('find-activity');
      h.advance(1);
      return h.met('find-activity')[0];
    };
    expect(listen()).toBe(false);
    audioOn = true;
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { filterHz: 12500 } });
    expect(listen()).toBe(false);
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { filterHz: 15000 } });
    expect(listen()).toBe(true);
  });

  it('O4 keeps both calls on time across 30 minutes of scan hops, log turnover and a reload', () => {
    const h = bench(hamSdrO04Data);
    h.m.setReceiveEngine(() => ({
      gainDb: null,
      levelDbfs: -90,
      noiseDbfs: -90,
      fullScaleFraction: 0,
      overloaded: false,
      tunedHz: 145210000,
      snrDb: 0,
      demodulated: true,
      squelchOpen: false,
    }));
    h.actOk({ type: 'connect', a: plug('usb', 'a'), b: plug('laptop', 'usb2') });
    h.actOk({ type: 'connect', a: plug('wide', 'usb'), b: plug('usb', 'b') });
    h.actOk({ type: 'hint', objectiveId: 'find-activity' });
    h.m.tick(7);
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { vfoMHz: 145.21, squelch: 2 } });
    h.actOk({ type: 'radio.store', deviceId: 'wide', slot: 0, name: 'Club' });
    h.m.tick(10);
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { vfoMHz: 462.5625, filterHz: 12500 } });
    h.actOk({ type: 'radio.store', deviceId: 'wide', slot: 1, name: 'Crew' });
    h.actOk({ type: 'radio.scan', deviceId: 'wide', on: true });
    for (let i = 1; i <= 900; i++) h.m.tick(10 + 2 * i);
    expect(h.m.events('radio:recall:wide')).toHaveLength(0);
    expect(h.m.events('hint:find-activity')).toHaveLength(1);
    expect(h.m.radio('wide')?.scanSinceS).toBe(1810);
    for (let i = 0; i < 405; i++) h.actOk({ type: 'decision', id: 'other', choice: 'x' });
    expect(h.m.events('radio:store:wide')).toHaveLength(0);
    expect(h.m.restoreState(h.m.getState())).toBe(true);
    const live = () => [h.m.channelOnAir(O04_LOW_HZ), h.m.channelOnAir(462562500)];
    expect(live()).toEqual([false, true]); // phase 11
    h.m.tick(1817);
    expect(live()).toEqual([true, false]); // phase 2
    h.actOk({ type: 'radio.recall', deviceId: 'wide', slot: 1 });
    expect(h.m.events('radio:recall:wide')).toHaveLength(1);
  });

  it('O4 saves the narrow filter with the channel', () => {
    const h = bench(hamSdrO04Data);
    expect(h.met('find-activity')).toEqual([false, false, false, false, false]);
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { vfoMHz: 462.5625, filterHz: 12500 } });
    h.actOk({ type: 'radio.store', deviceId: 'wide', slot: 0, name: 'One' });
    h.actOk({ type: 'radio.set', deviceId: 'wide', patch: { vfoMHz: 145.21, filterHz: 15000 } });
    h.actOk({ type: 'radio.recall', deviceId: 'wide', slot: 0 });
    expect(h.m.radio('wide')?.filterHz).toBe(12500);
    expect(h.m.radio('wide')?.spanHz).toBe(500000);
  });

  it('O4: the views hold as many stations as the worksheet says', () => {
    const inView = (spanHz: number) => O04_SCENE.stations.filter((s) => Math.abs(s.frequencyHz - O04_MIDDLE_HZ) <= spanHz / 2).length;
    expect(inView(1_000_000)).toBe(1);
    expect(inView(Math.max(...wideSpans(4_000_000).map((w) => w.hz)))).toBe(3);
  });

  it('O5 is solved by measuring the error, correcting it and checking on a higher band', () => {
    const h = bench(hamSdrO05Data);
    h.advance(2);
    expect(h.ok('find-the-reference')).toBe(false);
    h.tune(O05_LOW_HZ);
    expect(h.ok('find-the-reference')).toBe(true);

    const high = 'Above it: the receiver reads high';
    for (const wrong of [
      { side: high, hz: 0, ppm: 0 },
      { side: high, hz: 2000, ppm: 4.5 },
      { side: 'Below 446.000 MHz: the receiver reads low', hz: 446, ppm: 1 },
    ]) {
      h.actOk({ type: 'worksheet.answer', id: 'o05-measure', values: wrong });
      expect(h.ok('measure-the-error')).toBe(false);
    }
    h.actOk({ type: 'worksheet.answer', id: 'o05-measure', values: { side: high, hz: 400, ppm: 0.9 } });
    expect(h.ok('measure-the-error')).toBe(true);

    const correct = (ppm: number) => h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { ppm } });
    for (const [ppm, good] of [
      [0, false],
      [-1, false],
      [2, false],
      [0.5, true],
      [0.9, true],
      [1.5, true],
    ] as const) {
      correct(ppm);
      expect(h.met('correct-it')[0], `${ppm} ppm`).toBe(good);
    }
    correct(0.9);
    expect(h.ok('correct-it')).toBe(true);

    h.tune(O05_HIGH_HZ);
    h.actOk({
      type: 'worksheet.answer',
      id: 'o05-higher',
      values: { at1296: 1296, at146: 146, why: 'Because the error in ppm is the same at every frequency' },
    });
    expect(h.ok('check-it-higher-up')).toBe(true);
    h.actOk({
      type: 'worksheet.answer',
      id: 'o05-reference',
      values: { fm: 20, best: 'The club reference, locked to GPS, good to 0.01 ppm', rule: 'It is known better than the thing you are checking' },
    });
    expect(h.ok('pick-a-reference')).toBe(true);
  });

  it('O5: the receiver shows the reference high, by an amount the worksheet accepts', () => {
    const fs = 2_000_000;
    const n = 1 << 17;
    const shownHz = (carrierHz: number, ppmCorrection: number): number => {
      const src = new SimulatedRtlsdrSource({
        centerFrequencyHz: carrierHz - 250_000,
        sampleRateHz: fs,
        tunerGainDb: 40.2,
        ppmCorrection,
        transferBytes: n * 2,
        seed: O05_SEED,
        scene: O05_SCENE.stations.map((x) => ({ ...x, levelDbm: -60 })),
        ambient: false,
        tracks: { mono: new Float32Array(1), left: new Float32Array(1), right: new Float32Array(1) } as never,
      });
      const iq = src.renderBlock().data;
      let best = { hz: 0, power: -1 };
      // The line is within 3 kHz of the carrier: a plain sum at each step is quick enough
      for (let off = -3000; off <= 3000; off += 20) {
        const w = (-2 * Math.PI * (250_000 + off)) / fs;
        let re = 0;
        let im = 0;
        for (let i = 0; i < n; i++) {
          const a = (iq[2 * i] as number) - 127.5;
          const b = (iq[2 * i + 1] as number) - 127.5;
          re += a * Math.cos(w * i) - b * Math.sin(w * i);
          im += a * Math.sin(w * i) + b * Math.cos(w * i);
        }
        const power = re * re + im * im;
        if (power > best.power) best = { hz: off, power };
      }

      return best.hz;
    };
    expect(shownHz(O05_LOW_HZ, 0) / 446).toBeGreaterThan(1 - O05_TOLERANCE_PPM);
    expect(shownHz(O05_LOW_HZ, 0) / 446).toBeLessThan(1 + O05_TOLERANCE_PPM);
    expect(shownHz(O05_HIGH_HZ, 0)).toBeGreaterThan(1000);
    expect(Math.abs(shownHz(O05_HIGH_HZ, 1))).toBeLessThan(300);
  });

  it('O6 is solved by length, direction and place, and each one is needed', () => {
    const h = bench(hamSdrO06Data);
    h.advance(2);
    expect(h.met('read-the-start')).toEqual([false, false]);
    h.tune(O06_BEACON_HZ);
    h.actOk({ type: 'worksheet.answer', id: 'o06-length', values: { arm: 2 * O06_ARM_CM } });
    expect(h.met('read-the-start')).toEqual([true, false]);
    h.actOk({ type: 'worksheet.answer', id: 'o06-length', values: { arm: O06_ARM_CM } });
    expect(h.ok('read-the-start')).toBe(true);

    const set = (armM: number, orientation: 'vertical' | 'horizontal', place: 'bench' | 'sill'): number => {
      h.actOk({ type: 'antenna.adjust', deviceId: 'sdr-dipole', elementLengthsM: [armM, armM], orientation });
      if (h.m.device('sdr-dipole')?.antenna?.place !== place) h.actOk({ type: 'antenna.place', deviceId: 'sdr-dipole', place });
      h.advance(2);

      return h.read().snrDb as number;
    };
    const right = O06_ARM_CM / 100;
    const start = set(O06_SHORT_M, 'vertical', 'bench');
    expect(h.ok('set-the-length')).toBe(false);
    const long = set(0.5, 'vertical', 'bench');
    expect(h.ok('set-the-length')).toBe(true);
    expect(h.ok('turn-it-level')).toBe(false);
    const level = set(right, 'horizontal', 'bench');
    expect(h.ok('turn-it-level')).toBe(true);
    expect(h.met('move-to-the-sill')).toEqual([false, false]);
    const sill = set(right, 'horizontal', 'sill');
    expect(h.ok('move-to-the-sill')).toBe(true);
    // What the worksheet asks the player to find: turning helps most, the sill least
    expect(level - long).toBeGreaterThan(long - start + 3);
    expect(long - start).toBeGreaterThan(sill - level + 1);

    // The same three changes as the player's own recorded readings show them: no tie, and never another station
    const recorded = (
      [
        [O06_SHORT_M, 'vertical', 'bench'],
        [right, 'vertical', 'bench'],
        [right, 'horizontal', 'bench'],
        [right, 'horizontal', 'sill'],
      ] as const
    ).map(([arm, orientation, place]) => {
      set(arm, orientation, place);
      const said = h.actOk({ type: 'rx.record', deviceId: 'sdr', emitterId: 'club-net-1' }).message;
      expect(said).toMatch(/^Recorded: 144\.290 MHz, \d+ dB above noise\.$/u);
      const last = h.m.lastMeasurement({ quantity: ABOVE_NOISE });
      expect(last?.context).toMatchObject({ armACm: Math.round(arm * 1000) / 10, orientation, place });

      return last?.value as number;
    });
    const [byLength, byTurning, bySill] = [1, 2, 3].map((i) => recorded[i] - recorded[i - 1]);
    expect(byTurning).toBeGreaterThan(byLength + 3);
    expect(byLength).toBeGreaterThan(bySill + 2);

    // No two of the three are enough for the last step, and no other pair reaches the one before it
    expect(set(right, 'vertical', 'sill')).toBeLessThan(O06_LEVEL_SNR_DB);
    expect(h.ok('move-to-the-sill')).toBe(false);
    set(O06_SHORT_M, 'horizontal', 'sill');
    expect(h.ok('move-to-the-sill')).toBe(false);
    expect([start, long, level, sill].map((x) => Math.round(x))).toMatchInlineSnapshot(`
      [
        -6,
        11,
        31,
        38,
      ]
    `);

    h.actOk({
      type: 'worksheet.answer',
      id: 'o06-result',
      values: {
        most: 'Turning it from upright to level',
        least: 'Moving it from the bench to the sill',
        why: 'The beacon sends with a level antenna, and the two must match',
        home: 'Probably some gain, and you measure how much',
      },
    });
    expect(h.ok('say-what-helped')).toBe(true);

    set(right, 'horizontal', 'sill');
    const listen = 'listen-to-the-net';
    const radio = (squelch: number) => h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { mode: 'FM', filterHz: 15000, squelch } });
    radio(2);
    expect(h.met(listen)).toEqual([false, false, false]);
    radio(0);
    h.tune(146_940_000);
    const passStart = Math.ceil(h.m.nowS / 72) * 72;
    h.m.tick(passStart + 1);
    expect(h.met(listen)).toEqual([false, false, false]);
    radio(2);
    h.advance(1);
    const copy = () => h.m.liveReception('sdr')[0]?.intelligibility ?? 0;
    expect(h.m.liveReception('sdr')).toHaveLength(1);
    expect(copy()).toBeLessThan(0.9);
    expect(h.met(listen)).toEqual([false, false, false]);
    set(right, 'vertical', 'sill');
    expect(h.read().squelchOpen).toBe(true);
    expect(copy()).toBeGreaterThanOrEqual(0.98);
    expect(h.met(listen)).toEqual([true, false, false]);
    const shift = (vfoMHz: number) => h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz } });
    shift(146.9405);
    h.advance(1);
    expect(h.met(listen)[0]).toBe(true);
    shift(146.945);
    h.advance(1);
    expect(h.met(listen)[0]).toBe(false);
    shift(146.94);
    for (const end of [9, 15, 21, 28, 34, 41, 48, 55, 63]) {
      h.m.tick(passStart + end - 1);
      expect(copy()).toBeGreaterThanOrEqual(0.98);
      expect(h.read().squelchOpen).toBe(true);
      h.m.tick(passStart + end + 0.5);
      expect(h.m.liveReception('sdr')).toHaveLength(0);
      expect(h.read().squelchOpen).toBe(false);
    }
    h.m.tick(passStart + 71.9);
    expect(h.read().squelchOpen).toBe(false);
    h.m.tick(passStart + 73);
    expect(h.met(listen)).toEqual([true, true, false]);
    const values = {
      control: 'W0ZQP',
      first: 'K0VQX',
      third: 'N0QXV',
      message: 'Meet at the west gate at noon',
      turns: 'Net control calls on one station at a time so signals do not overlap',
    };
    h.actOk({ type: 'worksheet.answer', id: 'o06-net', values: { ...values, control: 'K0VQX' } });
    expect(h.ok(listen)).toBe(false);
    h.actOk({ type: 'worksheet.answer', id: 'o06-net', values });
    expect(h.ok(listen)).toBe(true);
  });

  it('keeps every mission a player already had open, from saved completed ids alone', () => {
    const locked = (id: string, done: string[]) => isScenarioLocked(hamTechScenarios.find((s) => s.id === id) as ScenarioData, done);
    expect(hamTechScenarios.slice(0, 7).map((s) => s.id)).toEqual(['ham-tech-s01', 'ham-sdr-o02', 'ham-sdr-o03', 'ham-sdr-o04', 'ham-sdr-o05', 'ham-sdr-o06', 'ham-tech-s05']);
    expect(locked('ham-sdr-o02', [])).toBe(true);
    expect(locked('ham-sdr-o02', ['ham-tech-s01'])).toBe(false);
    expect(locked('ham-sdr-o03', ['ham-tech-s01'])).toBe(true);
    expect(locked('ham-sdr-o03', ['ham-tech-s01', 'ham-sdr-o02'])).toBe(false);
    // saved before O2 and O3 existed
    expect(locked('ham-tech-s02', ['ham-tech-s01'])).toBe(false);
    expect(locked('ham-tech-s05', ['ham-tech-s01', 'ham-tech-s02', 'ham-tech-s03', 'ham-tech-s04'])).toBe(false);
  });
});
