import { hamTechScenarios } from '@app/campaigns/ham-sdr/tech';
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
});
