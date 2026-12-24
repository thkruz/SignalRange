import { orderFindings, touchedBy } from '@app/site3d/editor/problem-order';
import { addCable, removeCable } from '@app/site3d/editor/session';
import { checkLayout, type StationProblem } from '@app/site3d/editor/station-plan/check-layout';
import { describe, expect, it } from 'vitest';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '../../src/site3d/layout/site-layout';
import layoutFile from '../../src/site3d/layout/vt-01.json';

const catalog = catalogFile as unknown as PartsCatalog;
const vt01 = layoutFile as unknown as SiteLayout;
const IN = 'rx-modem.A:Receiver A input';
const OUT = 'if-hybrid:Combiner output';

const ordered = (before: SiteLayout, after: SiteLayout) => orderFindings(checkLayout(after, catalog), checkLayout(before, catalog), touchedBy(before, after));
const finding = (code: string, ref: string, more: Partial<StationProblem> = {}): StationProblem => ({
  severity: 'error',
  code,
  text: code,
  more: '',
  refs: [ref] as StationProblem['refs'],
  cables: [],
  ...more,
});

describe('the order of the findings after an edit', () => {
  const free = vt01.cables.filter((c) => c.to === IN || c.from === OUT).reduce((l, c) => removeCable(l, c.id), vt01);

  it('puts the level at the edited input first, and what follows from it after', { timeout: 30000 }, () => {
    const plugged = addCable(free, catalog, OUT, IN);
    if (!plugged.ok) {
      throw new Error('not plugged');
    }
    const { causes, followers, others } = ordered(free, plugged.layout);
    expect(causes[0]).toMatchObject({ code: 'level-over-limit', severity: 'error' });
    expect(causes[0].refs[0]).toBe(IN);
    expect(causes.length + followers.length + others.length).toBe(checkLayout(plugged.layout, catalog).length);
  });

  it('has nothing new after an edit that brings no fault', () => {
    const { causes, followers, others } = ordered(vt01, { ...vt01, items: [...vt01.items] });
    expect([causes, followers]).toEqual([[], []]);
    expect(others).toEqual(checkLayout(vt01, catalog));
  });

  it('counts a finding that got worse as new, and one with other values as known', () => {
    const touched = { ports: new Set(['a:In']), parts: new Set<string>(), cables: new Set<string>() };
    const was = [finding('level-over-limit', 'a:In', { severity: 'warning' }), finding('dc-into-port', 'a:In', { text: '5 V' })];
    const is = [finding('no-path', 'b:Out'), finding('dc-into-port', 'a:In', { text: '6 V' }), finding('level-over-limit', 'a:In')];
    const { causes, followers, others } = orderFindings(is, was, touched);
    expect([causes, followers, others].map((list) => list.map((p) => p.code))).toEqual([['level-over-limit'], ['no-path'], ['dc-into-port']]);
  });
});
