import { benchViews } from '@app/campaigns/ham-sdr/site3d/bench-views';
import equipment from '@app/campaigns/ham-sdr/site3d/equipment-parts.json';
import { inRoom } from '@app/campaigns/ham-sdr/site3d/mission-equipment';
import { antennaSeats, withEquipment } from '@app/campaigns/ham-sdr/site3d/shack-equipment';
import { shackCatalog, shackFile, shackLayout } from '@app/campaigns/ham-sdr/site3d/shack-layout';
import { feedsTo, withYardEquipment, YARD_COMPANIONS, yardCatalog, yardFile, yardLayout } from '@app/campaigns/ham-sdr/site3d/yard-place';
import { type Extent, overlapsOf } from '@app/site3d/editor/scenes/overlaps';
import { hiddenIn, withPieces } from '@app/site3d/editor/scenes/scene-views';
import type { PartsCatalog, PlacedItem, SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { describe, expect, it } from 'vitest';

const change = (layout: SiteLayout, part: string, to: Partial<PlacedItem>): SiteLayout => ({ ...layout, items: layout.items.map((i) => (i.part === part ? { ...i, ...to } : i)) });
const itemOf = (layout: SiteLayout, part: string): PlacedItem => layout.items.find((i) => i.part === part) as PlacedItem;

describe('the layout files with the equipment of the missions', () => {
  it('keeps the pieces out of the bare room', () => {
    for (const { items } of [shackLayout, yardLayout]) expect(items.filter((i) => /^(?:equipment|seat|wire-post)-|^(?:tripod|mast-raised|hf-battery)$/u.test(i.part))).toEqual([]);
    expect(shackFile.items.length - shackLayout.items.length).toBe(17);
    expect(yardFile.items.length - yardLayout.items.length).toBe(15);
  });

  it('has the places of a carried antenna where they were in the code', () => {
    expect(antennaSeats()).toEqual({ bench: [-0.5, -0.04], sill: [0.5, 1.04, -1.215], mast: { seat: [1.5, 2.685, -6.15], mark: [1.45, 0.95, -6.25] } });
    const moved = change(shackFile, 'seat-mast', { at: [1.6, 2.685, -6.15] });
    expect(antennaSeats(moved).mast).toEqual({ seat: [1.6, 2.685, -6.15], mark: [1.55, 0.95, -6.25] });
  });

  it('gives a second copy of a model its own place, and none to a third', () => {
    const added = withEquipment(shackLayout, ['psu-noisy', null, 'psu-noisy', 'psu-noisy', 'laptop']).items.slice(shackLayout.items.length);
    expect(added.map((i) => [i.part, i.at])).toEqual([
      ['equipment-psu-noisy', [0.55, 0.36, -0.93]],
      ['equipment-psu-noisy-2', [0.75, 0.36, -0.93]],
    ]);
  });

  it('measures a piece on a turned mast from the yard', () => {
    const turned = change(yardFile, 'tripod', { at: [1, 0, -2], rot: [0, 110, 0] });
    expect(inRoom(turned, change(turned, 'equipment-yagi-sat', { at: [0.1, 1.79, 0] }).items.find((i) => i.part === 'equipment-yagi-sat') as PlacedItem)).toMatchObject({
      at: [expect.closeTo(1 + 0.1 * Math.cos((110 * Math.PI) / 180), 5), 1.79, expect.closeTo(-2 - 0.1 * Math.sin((110 * Math.PI) / 180), 5)],
      rot: [0, -105, 0],
    });
    const { on, at, rot } = itemOf(withYardEquipment(yardLayout, ['yagi-sat']), 'equipment-yagi-sat');
    expect({ on, at, rot }).toEqual({ on: undefined, at: [1.75, 1.79, -3], rot: [0, 165, 0] });
  });

  it.each([
    ['wire-dipole', 'equipment-wire-dipole'],
    ['yagi-sat', 'tripod'],
    ['vertical-outdoor', 'mast-raised'],
  ])('bends the cable of a moved %s at the antenna and not at the table', (model, part) => {
    const was = feedsTo(yardLayout)[model];
    const { at } = itemOf(yardFile, part);
    const is = feedsTo(yardLayout, change(yardFile, part, { at: [at[0] + 0.4, at[1], at[2] - 0.2] }))[model];
    const by = is.map((p, i): Vec3 => [p[0] - was[i][0], p[1] - was[i][1], p[2] - was[i][2]]);
    expect(by[0]).toEqual([expect.closeTo(0.4, 6), 0, expect.closeTo(-0.2, 6)]);
    expect(by.at(-1)).toEqual([0, 0, 0]);
    for (let i = 1; i < by.length; i++) expect(by[i][0]).toBeLessThanOrEqual(by[i - 1][0] + 1e-9);
  });
});

const sizes = (layout: SiteLayout, own: PartsCatalog): Map<string, Extent> =>
  new Map(
    layout.items.map(({ part, model }) => {
      const [w, h, d] = { ...own, ...(equipment as unknown as PartsCatalog) }[model].size;

      return [part, { min: [-w / 2, 0, -d / 2], max: [w / 2, h, d / 2] }];
    })
  );

describe('the views of the editor', () => {
  it('has the bare scene and every mission of the bench and the yard', async () => {
    const [shack, yard] = [await benchViews('shack', shackFile), await benchViews('yard', yardFile, YARD_COMPANIONS)];
    expect(shack).toHaveLength(16);
    expect(shack[0]).toMatchObject({ id: '', name: 'Bare scene' });
    expect(shack.at(-1)?.parts.filter((p) => p.startsWith('seat-'))).toEqual(['seat-bench', 'seat-mast']);
    expect(yard).toHaveLength(4);
    expect(yard.find((v) => v.id === 'ham-tech-s10')?.parts).toEqual(expect.arrayContaining(['equipment-hf-radio', 'equipment-wire-dipole', 'wire-post-1', 'wire-post-2']));
    // Every piece of the files is there in some mission
    for (const [views, file] of [
      [shack, shackFile],
      [yard, yardFile],
    ] as const) {
      const seen = new Set(views.flatMap((v) => v.parts));
      expect(file.items.filter((i) => i.part.startsWith('equipment-') && !seen.has(i.part)).map((i) => i.part)).toEqual([]);
    }
  });

  it('hides what other missions have, and names the missions of a piece', async () => {
    const views = await benchViews('yard', yardFile, YARD_COMPANIONS);
    const [bare, s10] = [hiddenIn(views, ''), hiddenIn(views, 'ham-tech-s10')];
    expect(bare.has('equipment-hf-radio') && bare.has('mast-raised')).toBe(true);
    expect(s10.has('equipment-hf-radio')).toBe(false);
    expect(s10.has('equipment-yagi-sat')).toBe(true);
    const mission = { campaign: 'ham-sdr', id: 'ham-tech-s10', name: '10', objectives: [] };
    expect(withPieces(new Map(), views, [mission]).get('equipment-hf-radio')).toEqual([mission]);
  });
});

describe('pieces in each other', () => {
  const extents = sizes(shackFile, shackCatalog);
  const catalog = { ...shackCatalog, ...(equipment as unknown as PartsCatalog) };

  it('finds them in any mission that has both, and only there', () => {
    const view = (id: string, ...parts: string[]) => ({ id, name: id, parts });
    const views = [view('a', 'equipment-ht-fm', 'equipment-ant-analyzer'), view('b', 'equipment-ht-fm')];
    expect(overlapsOf(shackFile, catalog, views, extents)).toEqual([]);
    const { at } = itemOf(shackFile, 'equipment-ant-analyzer');
    const moved = change(shackFile, 'equipment-ht-fm', { at: [at[0] - 0.06, at[1], at[2]] });
    const [found, ...others] = overlapsOf(moved, catalog, views, extents);
    expect(others).toEqual([]);
    expect(found).toMatchObject({ a: 'equipment-ht-fm', b: 'equipment-ant-analyzer', views: [views[0]] });
    expect(found.depth).toBeCloseTo((0.103 + 0.0625) / 2 - 0.06, 3);
  });

  it('takes a turn into account, and not things that hold each other', () => {
    const views = [{ id: 'a', name: 'a', parts: ['tripod', 'equipment-yagi-sat'] }];
    const yard = { ...yardCatalog, ...(equipment as unknown as PartsCatalog) };
    expect(overlapsOf(yardFile, yard, views, sizes(yardFile, yardCatalog))).toEqual([]);
    const pair = [{ id: 'a', name: 'a', parts: ['equipment-mob-radio', 'equipment-ht-fm'] }];
    const near = change(shackFile, 'equipment-ht-fm', { at: [0.49, 0.76, -0.83] });
    expect(overlapsOf(near, catalog, pair, extents)).toEqual([]);
    expect(overlapsOf(change(near, 'equipment-mob-radio', { rot: [0, 90, 0] }), catalog, pair, extents)).toHaveLength(1);
  });

  it('lists none in the files as they are', async () => {
    const all = [
      ...overlapsOf(shackFile, catalog, await benchViews('shack', shackFile), extents),
      ...overlapsOf(yardFile, { ...yardCatalog, ...(equipment as unknown as PartsCatalog) }, await benchViews('yard', yardFile, YARD_COMPANIONS), sizes(yardFile, yardCatalog)),
    ];
    expect(all.map((o) => `${o.a} ${o.b} ${Math.round(o.depth * 1000)} ${o.views.map((v) => v.id)}`)).toEqual([]);
  });
});
