import { existsSync, readFileSync } from 'node:fs';
import { feedsTo, withYardEquipment, yardLayout } from '@app/campaigns/ham-sdr/site3d/yard-place';
import type { SceneSite } from '@app/site3d/editor/scenes/scene-site';
import { notHere, SCENE_NAMES, sceneSite } from '@app/site3d/editor/scenes/scene-sites';
import { EditSession, readLayout } from '@app/site3d/editor/session';
import { moveItem, removeItem } from '@app/site3d/layout/edit';
import { layoutText } from '@app/site3d/layout/layout-text';
import type { SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { describe, expect, it } from 'vitest';
import * as files from '../../scripts/site3d-scene-files.mjs';

const siteOf = async (name: string): Promise<SceneSite> => {
  const site = await sceneSite(name);
  if (!site) throw new Error(name);

  return site;
};
const move = (layout: SiteLayout, part: string, to: { at?: Vec3; rot?: Vec3 }): SiteLayout => {
  const done = moveItem(layout, part, to);
  if (!done.ok) throw new Error(part);

  return done.layout;
};

describe.each(SCENE_NAMES)('the scene %s in the level editor', (name) => {
  it('is saved again without a change as the same file', async () => {
    const site = await siteOf(name);
    expect(site.station.toLowerCase()).toBe(name);
    const file = files.sceneFile(name);
    const text = readFileSync(file?.layout ?? '', 'utf8').replaceAll('\r\n', '\n');
    for (const parts of file?.parts ?? []) expect(existsSync(parts)).toBe(true);
    const read = readLayout(text, site.station, site.catalog);
    if (!read.ok) throw new Error(read.why);
    expect(layoutText(read.layout)).toBe(text);
    const session = new EditSession(name, read.layout, site.catalog, undefined as unknown as Storage);
    expect(session.text).toBe(text);
    expect(session.isChanged).toBe(false);
  });

  it('has its fixed and needed things', async () => {
    const { layout, fixed, needed, catalog } = await siteOf(name);
    const parts = new Set(layout.items.map((i) => i.part));
    expect([...fixed, ...needed].filter((p) => !parts.has(p))).toEqual([]);
    expect(layout.items.filter((i) => !catalog[i.model])).toEqual([]);
  });
});

it('names the same scenes as the script that saves', () => {
  expect(files.SCENE_NAMES).toEqual(SCENE_NAMES);
});

it('says why an edit is not possible', async () => {
  const [shack, yard, camp] = await Promise.all(SCENE_NAMES.map(siteOf));
  expect(notHere(shack, shack.layout, move(shack.layout, 'bench', { at: [0.1, 0, -0.93] }))).toContain('part of the room');
  expect(notHere(shack, shack.layout, move(shack.layout, 'laptop', { at: [0, 0.76, -0.73] }))).toBeUndefined();
  expect(notHere(yard, yard.layout, move(yard.layout, 'bench', { rot: [0, 15, 0] }))).toContain('cannot be turned');
  expect(notHere(yard, yard.layout, move(yard.layout, 'bench', { at: [0.1, 0, -0.93] }))).toBeUndefined();
  const gone = removeItem(camp.layout, camp.catalog, 'chair');
  expect(gone.ok && notHere(camp, camp.layout, gone.layout)).toContain('one model');
});

describe('a yard table that was moved', () => {
  const moved = move(yardLayout, 'bench', { at: [0.3, 0, -1.03] });

  it('takes the equipment on it and the ends of the antenna cables along', () => {
    const at = (layout: SiteLayout, part: string): Vec3 | undefined => withYardEquipment(layout, ['hf-radio', 'wire-dipole']).items.find((i) => i.part.endsWith(part))?.at;
    const [was, is] = [at(yardLayout, 'hf-radio') ?? [0, 0, 0], at(moved, 'hf-radio') ?? [0, 0, 0]];
    expect([is[0] - was[0], is[1] - was[1], is[2] - was[2]].map((n) => Math.round(n * 1000) / 1000 + 0)).toEqual([0.3, 0, -0.1]);
    expect(at(moved, 'wire-dipole')).toEqual(at(yardLayout, 'wire-dipole'));
    const [before, after] = [feedsTo(yardLayout)['wire-dipole'], feedsTo(moved)['wire-dipole']];
    expect(after[0]).toEqual(before[0]);
    expect(after.at(-1)?.[0]).toBeCloseTo((before.at(-1)?.[0] ?? 0) + 0.3, 6);
  });
});
