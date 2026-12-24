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
import { evaluateWith } from '../../../src/ham/ham-conditions';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import type { ScenarioData } from '../../../src/ScenarioData';
import { isScenarioLocked } from '../../../src/scenario-manager';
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
  const tune = (hz: number) => {
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: hz / 1e6 } });
    h.advance(2);
  };
  const read = () => h.m.receiveEngineReading('sdr') as NonNullable<ReturnType<typeof h.m.receiveEngineReading>>;

  // The game latches a row once it has read true, so the marks can be visited one at a time
  const seen = new Set<string>();
  const look = (id: string) => {
    for (const [i, v] of met(id).entries()) if (v) seen.add(`${id}:${i}`);
  };
  const done = (id: string) => practical(data, id).every((_, i) => seen.has(`${id}:${i}`));

  return { ...h, met, tune, read, look, done, ok: (id: string) => met(id).every(Boolean) };
}

const plug = (deviceId: string, portId: string) => ({ deviceId, portId });

describe('opening missions O2 and O3', { timeout: 120_000 }, () => {
  it.each([
    ['O02', hamSdrO02Data],
    ['O03', hamSdrO03Data],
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

  it('keeps every mission a player already had open, from saved completed ids alone', () => {
    const locked = (id: string, done: string[]) => isScenarioLocked(hamTechScenarios.find((s) => s.id === id) as ScenarioData, done);
    expect(hamTechScenarios.slice(0, 4).map((s) => s.id)).toEqual(['ham-tech-s01', 'ham-sdr-o02', 'ham-sdr-o03', 'ham-tech-s02']);
    expect(locked('ham-sdr-o02', [])).toBe(true);
    expect(locked('ham-sdr-o02', ['ham-tech-s01'])).toBe(false);
    expect(locked('ham-sdr-o03', ['ham-tech-s01'])).toBe(true);
    expect(locked('ham-sdr-o03', ['ham-tech-s01', 'ham-sdr-o02'])).toBe(false);
    // saved before O2 and O3 existed
    expect(locked('ham-tech-s02', ['ham-tech-s01'])).toBe(false);
    expect(locked('ham-tech-s05', ['ham-tech-s01', 'ham-tech-s02', 'ham-tech-s03', 'ham-tech-s04'])).toBe(false);
  });
});
