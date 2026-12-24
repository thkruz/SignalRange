import '@app/campaigns/frontline/campaign-data';
import { nextOf } from '@app/campaigns/frontline/next-lines';
import { frontlineScenarios } from '@app/campaigns/frontline/scenarios';
import { describe, expect, it } from 'vitest';

const rowsOf = (index: number) =>
  frontlineScenarios[index].objectives.flatMap((o) =>
    o.conditions.filter((c) => c.type !== 'mission-brief-opened').map((c) => ({ row: `${o.id}: ${c.description}`, c, next: c.next ?? '' }))
  );

describe('C6 next lines', () => {
  it.each(frontlineScenarios.map((s, i) => [i + 1, s.id] as const))('mission %i (%s): every row says what to do next', (n) => {
    const rows = rowsOf(n - 1);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.filter((r) => !r.next).map((r) => r.row)).toEqual([]);
  });

  it('uses labels, never an id, an old page name or a leftover of the template', () => {
    const bad = frontlineScenarios
      .flatMap((_, i) => rowsOf(i))
      .filter((r) => /\btray\b|\btab\b|undefined|—|\b[a-z0-9]+-[a-z]+-[a-z]+\b|\b(?:skylink|vsat|fwd|forward|ola)-/u.test(r.next));
    expect(bad.map((r) => `${r.row} => ${r.next}`)).toEqual([]);
  });

  it('names the form of each form row by the title printed on it', () => {
    for (const s of frontlineScenarios) {
      for (const c of s.objectives.flatMap((o) => o.conditions)) {
        const form = /^c6:handover(?:Valid|Current):([^:]+)/u.exec(c.id ?? '')?.[1];
        if (!form) continue;
        const title = s.settings.physicalPlant?.handovers?.find((f) => f.id === form)?.title;
        expect(title, `${s.id} ${form}`).toBeTruthy();
        expect(nextOf(c, s.settings.physicalPlant!)).toContain(`"${title}"`);
      }
    }
  });

  it('a line written by hand stays', () => {
    const dish = rowsOf(0).find((r) => r.c.params?.partId === 'skylink-dish');
    expect(dish?.next).toContain('tent door');
  });
});
