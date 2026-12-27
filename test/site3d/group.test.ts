import catalogFile from '@app/site3d/catalog/parts-catalog.json';
import { type Clip, copyGroup, moveItems, moveUnits, type PasteTo, pasteGroup, removeGroup, withStanding } from '@app/site3d/layout/group';
import gwFile from '@app/site3d/layout/gw-01.json';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { partTransform, splitRef } from '@app/site3d/layout/transform';
import { parseLayout, validate } from '@app/site3d/layout/validate';
import vtFile from '@app/site3d/layout/vt-01.json';
import { describe, expect, it } from 'vitest';

const catalog = catalogFile as unknown as PartsCatalog;
const vt = vtFile as unknown as SiteLayout;
const gw = gwFile as unknown as SiteLayout;
const DESK = 'sit-stand-desk.1';
const models = new Set(Object.keys(catalog));
const to: PasteTo = { room: 'operations', at: [-3, -3], rack: 'rack-1', models };

const taken = <T extends { readonly ok: boolean }>(done: T): Extract<T, { readonly ok: true }> => {
  if (!done.ok) {
    throw new Error(JSON.stringify(done));
  }

  return done as Extract<T, { readonly ok: true }>;
};
const why = (done: { readonly ok: boolean; readonly why?: string }): string => (done.ok ? 'done' : (done.why ?? ''));
const placeOf = (l: SiteLayout, part: string): readonly number[] => taken(partTransform(l, catalog, part)).at;
const text = (l: SiteLayout): string[] => validate(l, catalog).map((p) => JSON.stringify(p));
const clipOf = (l: SiteLayout, parts: readonly string[]): Clip => taken(copyGroup(l, parts)).clip;
const rackOne = vt.racks[0];
const blanks = rackOne.units.filter((u) => u.model.startsWith('blank'));

describe('a group of parts', () => {
  it('moves a desk with everything on it once, also when all of it is selected', () => {
    const all = withStanding(vt, [DESK]);
    expect(all.size).toBeGreaterThan(8);
    const next = taken(moveItems(vt, catalog, all, { by: [0.25, 0, -0.1] })).layout;
    const room = vt.rooms.find((r) => r.id === 'operations');
    expect(room?.turn).toBe(0);
    for (const part of all) {
      const [a, b] = [placeOf(vt, part), placeOf(next, part)];
      expect([b[0] - a[0], b[1] - a[1], b[2] - a[2]].map((n) => Math.round(n * 1000) / 1000 + 0)).toEqual([0.25, 0, -0.1]);
    }
    expect(taken(moveItems(next, catalog, all, { by: [-0.25, 0, 0.1] })).layout).toEqual(vt);
  });

  it('turns two things around the middle between them, and four quarters bring them back', () => {
    const pair = [DESK, 'coffee-table'];
    const middle = (l: SiteLayout): number[] => [0, 2].map((k) => (placeOf(l, pair[0])[k] + placeOf(l, pair[1])[k]) / 2);
    const once = taken(moveItems(vt, catalog, pair, { turn: 90 })).layout;
    expect(middle(once)[0]).toBeCloseTo(middle(vt)[0], 3);
    expect(middle(once)[1]).toBeCloseTo(middle(vt)[1], 3);
    expect(placeOf(once, DESK)[0]).not.toBeCloseTo(placeOf(vt, DESK)[0], 1);
    const round = [1, 2, 3, 4].reduce((l) => taken(moveItems(l, catalog, pair, { turn: 90 })).layout, vt);
    for (const part of pair) {
      placeOf(round, part).forEach((n, k) => {
        expect(n).toBeCloseTo(placeOf(vt, part)[k], 3);
      });
    }
  });

  it('moves rack units together, and refuses when one has no room', () => {
    const [low, high] = [...rackOne.units].sort((a, b) => a.u - b.u);
    const cleared = taken(removeGroup(vt, catalog, [low.part])).layout;
    const height = high.u - low.u;
    const next = taken(moveUnits(cleared, catalog, [high.part], -height)).layout;
    expect(next.racks[0].units.find((u) => u.part === high.part)?.u).toBe(low.u);
    expect(why(moveUnits(vt, catalog, [high.part], -height))).toContain(`${low.part} is in the way`);
    expect(why(moveUnits(vt, catalog, [low.part, high.part], -40))).toContain('would stick out of');
  });

  it('refuses to move rack units and room things together, and what belongs to a rack', () => {
    const mixed = [DESK, blanks[0].part];
    expect(why(moveItems(vt, catalog, mixed, { by: [1, 0, 0] }))).toContain('cannot be moved together');
    expect(why(moveUnits(vt, catalog, mixed, 1))).toContain('cannot be moved together');
    expect(why(moveItems(vt, catalog, ['pdu.A', DESK], { by: [1, 0, 0] }))).toContain('part of a rack');
  });

  it('deletes everything with its cables, and leaves a layout that can be read', () => {
    const done = taken(removeGroup(vt, catalog, [DESK, blanks[0].part, 'monitor.1A']));
    expect(done.parts).toBe(withStanding(vt, [DESK]).size + 1);
    expect(done.layout.cables.some((c) => [c.from, c.to].some((e) => splitRef(e).part === 'monitor.1A'))).toBe(false);
    expect(taken(parseLayout(JSON.parse(JSON.stringify(done.layout)), catalog)).layout).toBeTruthy();
  });
});

describe('copy and paste', () => {
  const group = [DESK, 'workstation.1'];
  const cables = (l: SiteLayout, c: Clip): number => c.cables.length + l.cables.length;

  it.each([
    ['within VT-01', vt, vt],
    ['from VT-01 to GW-01', vt, gw],
    ['from GW-01 to VT-01', gw, vt],
  ])('gives parts, cables and routes new names %s', (_name, from, into) => {
    // Through text, as it goes from one page to the other
    const clip = JSON.parse(JSON.stringify(clipOf(from, group))) as Clip;
    expect(clip.cables.length).toBeGreaterThan(3);
    const done = taken(pasteGroup(into, catalog, clip, to));
    const { layout } = done;
    const parts = [...layout.racks.flatMap((r) => r.units), ...layout.items].map((p) => p.part);
    for (const list of [parts, layout.cables.map((c) => c.id), layout.routes.map((r) => r.id)]) {
      expect(new Set(list).size).toBe(list.length);
    }
    expect(layout.cables.length).toBe(cables(into, clip));
    const added = parts.slice(-clip.items.length);
    const fresh = layout.cables.slice(into.cables.length);
    expect(fresh.flatMap((c) => [c.from, c.to]).every((e) => added.includes(splitRef(e).part))).toBe(true);
    // The place to paste to is beyond a wall of the smaller room, which the editor only lists
    expect(text(layout).filter((p) => !text(into).includes(p) && !p.includes('outside-walls'))).toEqual([]);
    expect(taken(parseLayout(JSON.parse(JSON.stringify(layout)), catalog)).layout).toBeTruthy();
    const desk = done.parts.find((p) => p.startsWith('sit-stand-desk')) as string;
    expect(withStanding(layout, [desk]).size).toBe(withStanding(from, [DESK]).size);
  });

  it('puts copied rack units into free space, or says that there is none', () => {
    const [unit] = rackOne.units.filter((u) => catalog[u.model].rackUnits === 1);
    const clip = clipOf(vt, [unit.part]);
    const empty: SiteLayout = { ...vt, racks: vt.racks.map((r) => (r.id === 'rack-1' ? { ...r, units: r.units.filter((u) => u !== unit) } : r)) };
    const done = taken(pasteGroup(empty, catalog, clip, to));
    expect(done.layout.racks[0].units.find((u) => u.part === done.parts[0])?.u).toBe(unit.u);
    expect(why(pasteGroup(vt, catalog, clip, to))).toContain('no free space of 1 U');
  });

  it('refuses a part that the other station cannot use, and one whose support is not there', () => {
    const clip = clipOf(vt, group);
    expect(why(pasteGroup(gw, catalog, clip, { ...to, models: new Set([...models].filter((m) => m !== 'monitor')) }))).toBe('Not pasted: GW-01 has no drawing of monitor.');
    const books = clipOf(vt, ['kettle']);
    expect(why(pasteGroup(gw, catalog, books, to))).toContain('kettle stands on cabinet');
    expect(taken(pasteGroup(vt, catalog, books, to)).parts).toHaveLength(1);
  });
});
