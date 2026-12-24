import fs from 'node:fs';
import catalogFile from '@app/site3d/catalog/parts-catalog.json';
import { lightRecord, staleLight } from '@app/site3d/editor/light';
import { addCable, dropUnit, EditSession, nudgeItem, readLayout, removeCable } from '@app/site3d/editor/session';
import { addItem, removeItem, removeUnit, replaceItem } from '@app/site3d/layout/edit';
import { layoutText } from '@app/site3d/layout/layout-text';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import layoutFile from '@app/site3d/layout/vt-01.json';
import { SITES } from '@app/site3d/sites';
import { describe, expect, it } from 'vitest';

const catalog = catalogFile as unknown as PartsCatalog;
const file = layoutFile as unknown as SiteLayout;
const store = (): Storage => {
  const map = new Map<string, string>();

  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) } as Storage;
};
const unit = file.racks[0].units[0];
describe('level editor session', () => {
  it('writes the file of the layout exactly as it is in the repo', () => {
    expect(layoutText(file)).toBe(fs.readFileSync('src/site3d/layout/vt-01.json', 'utf8'));
  });

  it('is identical after moving a unit to another rack and back', () => {
    const s = new EditSession('vt-01', file, catalog);
    // Every rack of VT-01 is full, so a blank panel of rack 3 goes first
    const gap = file.racks[2].units.find((x) => catalog[x.model].rackUnits === 1);
    const x = file.racks[0].units.find((y) => catalog[y.model].rackUnits === 1);
    if (!gap || !x) throw new Error('nothing of one unit');
    const cleared = removeUnit(s.layout, catalog, gap.part);
    if (cleared.ok === false) throw new Error('remove');
    s.apply(cleared.layout);
    const start = s.text;
    const move = { x, rack: file.racks[2].id, u: gap.u };
    const out = dropUnit(s.layout, catalog, move.x.part, move);
    if (out.fit === 'refused') throw new Error(out.why);
    s.apply(out.layout);
    expect(s.isChanged).toBe(true);
    const back = dropUnit(s.layout, catalog, move.x.part, { rack: file.racks[0].id, u: move.x.u });
    if (back.fit === 'refused') throw new Error(back.why);
    s.apply(back.layout);
    expect(s.text).toBe(start);
    s.undo();
    s.undo();
    s.undo();
    expect(s.text).toBe(layoutText(file));
  });

  it('swaps two units and back to the same file', () => {
    const [one, two] = file.racks[0].units;
    const there = dropUnit(file, catalog, one.part, { rack: 'rack-1', u: two.u });
    expect(there.fit).toBe('swap');
    if (there.fit === 'refused') return;
    const s = new EditSession('vt-01', file, catalog);
    s.apply(there.layout);
    const back = dropUnit(s.layout, catalog, one.part, { rack: 'rack-1', u: one.u });
    if (back.fit === 'refused') throw new Error(back.why);
    s.apply(back.layout);
    expect(s.text).toBe(layoutText(file));
  });

  it('refuses a slot that does not fit and says why', () => {
    const drop = dropUnit(file, catalog, unit.part, { rack: 'rack-1', u: 99 });
    expect(drop).toMatchObject({ fit: 'refused' });
    expect(drop.fit === 'refused' && drop.why).toContain('stick out of');
  });

  it('keeps work over a reload, and drops a draft of an older file', () => {
    const kept = store();
    const s = new EditSession('vt-01', file, catalog, kept);
    const lamp = nudgeItem(s.layout, 'floor-lamp', [0.1, 0, 0]);
    if (lamp.ok === false) throw new Error('lamp');
    s.apply(lamp.layout);
    expect(new EditSession('vt-01', file, catalog, kept).text).toBe(s.text);
    expect(new EditSession('vt-01', { ...file, station: 'VT-02' }, catalog, kept).isDraftStale).toBe(true);
  });

  it('undoes, redoes and marks the light out of date for a moved lamp only', () => {
    const s = new EditSession('vt-01', file, catalog);
    const lamp = nudgeItem(s.layout, 'floor-lamp', [0.1, 0, 0], 15);
    if (lamp.ok === false) throw new Error('lamp');
    s.apply(lamp.layout);
    expect(staleLight(lightRecord(s.file, catalog), s.layout, catalog)).toEqual(['floor-lamp']);
    s.undo();
    expect(s.text).toBe(layoutText(file));
    expect(staleLight(lightRecord(s.file, catalog), s.layout, catalog)).toEqual([]);
    s.redo();
    expect(s.isChanged).toBe(true);
  });

  it('adds a cable where canConnect allows it and gives its reason where not', () => {
    const [link] = file.cables.filter((c) => c.kind === 'lan');
    const without = removeCable(file, link.id);
    expect(addCable(without, catalog, link.from, link.to)).toMatchObject({ ok: true });
    expect(addCable(file, catalog, link.from, link.to)).toMatchObject({ ok: false, why: expect.stringContaining('already has its cable') });
    const power = file.cables.find((c) => c.kind === 'power');
    const refused = addCable(without, catalog, link.from, power?.to ?? '');
    expect(refused.ok).toBe(false);
    expect(refused.ok === false && refused.why.length).toBeGreaterThan(10);
  });

  it('adds, replaces and removes a thing', () => {
    const added = addItem(file, catalog, 'kettle', 'operations', [-6, 0, 0]);
    if (added.ok === false) throw new Error('add');
    expect(staleLight(lightRecord(file, catalog), added.layout, catalog)).toEqual([added.part]);
    const swapped = replaceItem(added.layout, catalog, added.part, 'box');
    expect(swapped.ok && swapped.layout.items.at(-1)?.model).toBe('box');
    const gone = removeItem(added.layout, catalog, added.part);
    expect(gone.ok && layoutText(gone.layout)).toBe(layoutText(file));
    const laptop = removeItem(file, catalog, 'laptop');
    expect(laptop.ok && laptop.cables.length).toBeGreaterThan(0);
  });
});

describe('a layout file opened in the editor', () => {
  const why = (text: string): string => {
    const read = readLayout(text, file.station, catalog);

    return read.ok ? '' : read.why;
  };

  it('is taken when it is a layout of this station', () => {
    expect(readLayout(layoutText(file), file.station, catalog).ok).toBe(true);
  });

  it('is refused with a reason otherwise', () => {
    expect(why('{"version":')).toContain('damaged');
    expect(why('[1]')).toContain('not a station layout');
    expect(why(JSON.stringify({ ...file, version: 2 }))).toContain('newer');
    expect(why(JSON.stringify({ ...file, station: 'GW-01' }))).toContain('GW-01');
    expect(why(JSON.stringify({ ...file, racks: 'none' }))).not.toBe('');
  });

  it('keeps its own order, so that it saves as it was opened', () => {
    const [first, ...rest] = file.racks[0].units;
    const other = { ...file, racks: [{ ...file.racks[0], units: [...rest, first] }, ...file.racks.slice(1)] };
    const s = new EditSession('vt-01', file, catalog);
    s.openLayout(other);
    expect(s.text).toBe(layoutText(other));
    s.undo();
    expect(s.text).toBe(layoutText(file));
  });

  it('counts as saved only what was sent', () => {
    const storage = store();
    const s = new EditSession('vt-01', file, catalog, storage);
    const [one, two] = file.racks[0].units;
    const swap = dropUnit(file, catalog, one.part, { rack: 'rack-1', u: two.u });
    if (swap.fit === 'refused') throw new Error(swap.why);
    const sent = s.layout;
    s.apply(swap.layout);
    s.saved(sent);
    expect(s.isChanged).toBe(true);
    expect(storage.getItem('sr-level-editor:vt-01')).not.toBeNull();
  });
});

describe('the light after a save', () => {
  it('stays out of date in the saved layout, and the record in the repository is readable for both stations', async () => {
    for (const site of Object.values(SITES)) {
      const [layout, light] = await Promise.all([site.layout(), site.light()]);
      const unit = layout.racks[0].units[0];
      expect(Object.keys(light).length).toBeGreaterThan(100);
      const before = staleLight(light, layout, catalog);
      const saved: SiteLayout = { ...layout, racks: [{ ...layout.racks[0], units: [{ ...unit, u: unit.u + 1 }, ...layout.racks[0].units.slice(1)] }, ...layout.racks.slice(1)] };
      expect(staleLight(light, saved, catalog)).toEqual(expect.arrayContaining([...before, unit.part]));
      const gone: SiteLayout = { ...layout, items: layout.items.filter((i) => i.part !== 'floor-lamp') };
      expect(staleLight(light, gone, catalog)).toContain('floor-lamp');
    }
  });
});
