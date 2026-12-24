import type { CampaignData } from '@app/campaigns/campaign-types';
import { hamTechScenarios } from '@app/campaigns/ham-sdr/tech';
import { findContinueMission } from '@app/game-menu/continue-mission';
import type { Checkpoint, ScenarioProgress } from '@app/user-account/types';
import { describe, expect, it } from 'vitest';

const NEW_ORDER = ['s01', 'o02', 'o03', 'o04', 'o05', 'o06', 's05', 's02', 's03', 's04', 's06', 's07', 's08', 's09', 's11', 's10', 's12'];
/** What each mission asked for before version 2: first S1 to S12 by number, later with O2 and O3 beside them */
const OLD: Readonly<Record<string, string | null>> = {
  s01: null,
  o02: 's01',
  o03: 'o02',
  s02: 's01',
  s03: 's02',
  s04: 's03',
  s05: 's04',
  s06: 's05',
  s07: 's06',
  s08: 's07',
  s09: 's08',
  s10: 's09',
  s11: 's10',
  s12: 's11',
};

const short = (id: string): string => id.slice(-3);
const openNow = (done: readonly string[]): string[] =>
  hamTechScenarios.filter((s) => (s.prerequisiteScenarioIds ?? []).every((id) => done.includes(short(id)))).map((s) => short(s.id));
const openBefore = (done: readonly string[]): string[] => Object.keys(OLD).filter((id) => OLD[id] === null || done.includes(OLD[id] ?? ''));

/** Every save the old order could make: some missions by number, and none, one or both of O2 and O3 */
const oldSaves = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((n) => {
  const byNumber = Array.from({ length: n }, (_, i) => `s${String(i + 1).padStart(2, '0')}`);

  return (n === 0 ? [[]] : [[], ['o02'], ['o02', 'o03']]).map((opening) => [...byNumber, ...opening]);
});

describe('campaign 3 play order', () => {
  it('is receive, transmit, space, HF, with places numbered from 1', () => {
    expect(hamTechScenarios.map((s) => short(s.id))).toEqual(NEW_ORDER);
    expect(hamTechScenarios.map((s) => s.number)).toEqual(NEW_ORDER.map((_, i) => i + 1));
  });

  it('asks only for missions that come earlier', () => {
    for (const [i, s] of hamTechScenarios.entries()) {
      for (const id of s.prerequisiteScenarioIds ?? []) expect(NEW_ORDER.slice(0, i), s.id).toContain(short(id));
    }
  });

  it('opens the next mission when each one is finished in order', () => {
    for (const [i, id] of NEW_ORDER.entries()) expect(openNow(NEW_ORDER.slice(0, i))).toContain(id);
  });

  it.each(oldSaves.map((done) => [done.join(' ') || 'a new game', done] as const))('keeps open what was open with %s', (_, done) => {
    const open = openNow(done);
    for (const id of [...openBefore(done), ...done]) expect(open).toContain(id);
  });

  // Version 2 grew: first without O4 to O6, then with one more of them at a time
  it.each([3, 4, 5])('keeps open what was open in version 2 with the opening missions up to O%i', (last) => {
    const order = NEW_ORDER.filter((id) => !id.startsWith('o') || Number(id.slice(1)) <= last);
    const asked: Readonly<Record<string, string>> = { s05: 's01', s02: 's01', s10: 's09' };
    for (let n = 0; n <= order.length; n++) {
      const done = order.slice(0, n);
      const before = order.filter((id, i) => i === 0 || done.includes(asked[id] ?? order[i - 1]));
      expect(openNow(done), done.join(' ')).toEqual(expect.arrayContaining(before));
    }
  });

  it.each(Object.keys(OLD))('offers to go on with %s, saved in the middle under the old order', async (id) => {
    const at = Object.keys(OLD).indexOf(id);
    const asked = id.startsWith('s') ? Object.keys(OLD).filter((s, i) => s.startsWith('s') && i < at) : Object.keys(OLD).slice(0, at);
    const mission = hamTechScenarios.find((s) => short(s.id) === id) as (typeof hamTechScenarios)[number];
    const idOf = (name: string): string => (hamTechScenarios.find((s) => short(s.id) === name) as typeof mission).id;
    const progress = asked.map((name) => ({ scenarioId: idOf(name), completedAt: '2026-11-01T00:00:00Z', score: 100 }) as unknown as ScenarioProgress);
    const campaign = { id: 'ham-sdr', scenarios: hamTechScenarios } as unknown as CampaignData;
    const checkpoint = { savedAt: '2026-11-02T00:00:00Z', state: { objectiveStates: [] } } as unknown as Checkpoint;
    const found = await findContinueMission(
      progress,
      [campaign],
      async (scenario) => scenario === mission.id,
      async () => checkpoint
    );

    expect(found?.mission.id).toBe(mission.id);
    expect(found?.checkpoint).toBe(checkpoint);
  });
});
