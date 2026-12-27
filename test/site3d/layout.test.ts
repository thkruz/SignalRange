import { addUnit, cablesOf, canPlace, type Edit, freeSlots, moveItem, moveUnit, removeUnit, replaceUnit, swapUnits } from '@app/site3d/layout/edit';
import { record, redo, startHistory, undo } from '@app/site3d/layout/history';
import { layoutText } from '@app/site3d/layout/layout-text';
import { explain } from '@app/site3d/layout/problems';
import { addRoute, moveRoute, removeRoute, routePath } from '@app/site3d/layout/routes';
import type { PartsCatalog, SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { findPart, partTransform, portInRoom, RACK_UNIT, roomToStation } from '@app/site3d/layout/transform';
import { parseLayout, validate } from '@app/site3d/layout/validate';
import { describe, expect, it } from 'vitest';
import vt01File from './fixtures/one-rack.json';
import catalogFile from './fixtures/one-rack-catalog.json';

const catalog = catalogFile as unknown as PartsCatalog;
const vt01 = vt01File as unknown as SiteLayout;
const copy = (): any => structuredClone(vt01File);

const close = (actual: Vec3, expected: Vec3): void => {
  for (const i of [0, 1, 2]) expect(actual[i]).toBeCloseTo(expected[i], 6);
};
const good = <T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> => {
  if (result.ok === false) throw new Error(JSON.stringify(result));

  return result as Extract<T, { ok: true }>;
};
const bad = (result: Edit) => (result.ok === false ? result.reason : 'it was allowed');
const slot = (layout: SiteLayout, part: string) => {
  const found = findPart(layout, part);

  return found && 'unit' in found ? [found.rack.id, found.unit.u] : undefined;
};

describe('the Vermont layout', () => {
  it('is valid and keeps all 175 cables', () => {
    const parsed = parseLayout(vt01File, catalog);
    expect(parsed.ok === false ? parsed.problems : []).toEqual([]);
    expect(vt01.cables).toHaveLength(175);
  });

  it('has a connector for every end inside, and only the phone has none', () => {
    const ends = vt01.cables.flatMap((c) => [c.from, c.to]).filter((e) => !e.startsWith('@'));
    const ports = ends.map((e) => ({ e, port: good(portInRoom(vt01, catalog, e)) }));
    for (const { port } of ports) expect(Math.hypot(...port.out)).toBeCloseTo(1, 9);
    expect(ports.filter((p) => p.port.isWireless).map((p) => p.e)).toEqual(['phone']);
  });

  it('reads back what it writes', () => {
    expect(JSON.parse(layoutText(vt01))).toEqual(vt01File);
  });
});

// Mistakes in the art's list of cables, not in the rule: four links name a connector that cannot take that cable
const FINDINGS = ['link-2', 'link-3', 'link-51', 'link-52'];
const errors = (layout: SiteLayout) => {
  const found = validate(layout, catalog);

  return found.filter((p) => !FINDINGS.includes(p.subject));
};

describe('the cables of Vermont', () => {
  it('all connect, but for the four that are known to be wrong', () => {
    const parsed = good(parseLayout(vt01File, catalog));
    expect(parsed.warnings.map((p) => [p.code, p.subject])).toEqual(FINDINGS.map((id) => ['does-not-connect', id]));
  });

  it('warns about a second cable in one socket and still opens the layout', () => {
    const l = copy();
    for (const n of [1, 2]) l.cables.push({ id: `extra-${n}`, from: `net-switch.A:Port ${n + 21}`, to: 'router:GE 0/0/1', kind: 'lan', carries: 'x' });
    expect(good(parseLayout(l, catalog)).warnings).toContainEqual(expect.objectContaining({ code: 'port-full', subject: 'router:GE 0/0/1' }));
  });
});

describe('the cable routes of Vermont', () => {
  it('join into one way from the rack to the outside and to the desks', () => {
    const near = new Map<string, string[]>(vt01.routes.map((r) => [r.id, []]));
    for (const { id, joins = [] } of vt01.routes) for (const other of joins) near.get(id)?.push(other) && near.get(other)?.push(id);
    const reached = new Set(['rack-1-signal']);
    for (const id of reached) for (const other of near.get(id) ?? []) reached.add(other);
    for (const id of ['entry-plate', 'brush-panel.1', 'service-desk', 'desk-1', 'desk-2-right']) expect(reached).toContain(id);
  });

  it('move with their rack and their unit', () => {
    const at = (layout: SiteLayout, id: string) => good(routePath(layout, catalog, layout.routes.find((r) => r.id === id) as any)).path[0];
    const rackMoved: SiteLayout = { ...vt01, racks: vt01.racks.map((r) => (r.id === 'rack-1' ? { ...r, at: [r.at[0] + 1, r.at[1], r.at[2]] } : r)) };
    for (const id of ['rack-1-signal', 'brush-panel.1']) expect(at(rackMoved, id)[0] - at(vt01, id)[0]).toBeCloseTo(1, 9);
    const { layout } = good(moveUnit(vt01, catalog, 'brush-panel.1', { rack: 'rack-2', u: 14 }));
    expect(at(layout, 'brush-panel.1')[0]).not.toBeCloseTo(at(vt01, 'brush-panel.1')[0], 3);
  });

  it('are refused when they make no sense', () => {
    const route = {
      id: 'new',
      room: 'equipment',
      type: 'tray',
      path: [
        [0, 2, 0],
        [1, 2, 0],
      ],
      width: 0.1,
      depth: 0.1,
      kinds: ['lan'],
    } as any;
    expect(good(addRoute(vt01, catalog, route)).layout.routes).toHaveLength(vt01.routes.length + 1);
    expect(good(addRoute(vt01, catalog, { ...route, type: 'pass', path: [[0, 2, 0]] })).ok).toBe(true);
    const codes = [
      { id: 'ladder' },
      { path: [[0, 2, 0]] },
      { kinds: [] },
      { joins: ['nothing'] },
      { joins: ['new'] },
      { room: 'attic' },
      { on: 'nothing' },
      { room: 'operations', on: 'rack-1' },
    ].map((change) => (bad(addRoute(vt01, catalog, { ...route, ...change })) as any).code);
    expect(codes).toEqual(['duplicate-id', 'bad-shape', 'bad-shape', 'unknown-route', 'unknown-route', 'unknown-room', 'unknown-part', 'wrong-room']);
    expect(bad(moveRoute(vt01, catalog, 'ladder', { kinds: [] }))).toMatchObject({ code: 'bad-shape' });
    expect(bad(removeRoute(vt01, 'nothing'))).toMatchObject({ code: 'unknown-route' });
  });

  it('go with a removed unit, and out of the joins of the others', () => {
    const { layout, routes } = good(removeUnit(vt01, catalog, 'brush-panel.1'));
    expect(routes.map((r) => r.id)).toEqual(['brush-panel.1']);
    expect(errors(layout)).toEqual([]);
    expect(errors(good(removeRoute(vt01, 'ladder')).layout)).toEqual([]);
  });
});

describe('transforms', () => {
  it('puts a connector on its unit in the rack', () => {
    const { rackUnits = 0, ports } = catalog.hpa;
    const port = ports.find((p) => p.label === 'RF output (J2)');
    const placed = good(portInRoom(vt01, catalog, 'hpa.A:RF output (J2)'));
    close(placed.at, [1.6 + (port?.at[0] ?? 0), 0.075 + (19 + rackUnits / 2) * RACK_UNIT + (port?.at[1] ?? 0), 0.06 + (port?.at[2] ?? 0)]);
    close(placed.out, port?.out ?? [0, 0, 0]);
  });

  it('turns connectors, parts and what stands on them with a rack', () => {
    const turned: SiteLayout = { ...vt01, racks: vt01.racks.map((r) => (r.id === 'rack-1' ? { ...r, turn: 90 } : r)) };
    // A quarter turn about Y takes +Z to +X and +X to -Z
    const [before, after] = [vt01, turned].map((l) => good(portInRoom(l, catalog, 'if-filter:Port 1')));
    const offset = [before.at[0] - 1.6, before.at[1] - 0.075, before.at[2] - 0.06];
    close(after.at, [1.6 + offset[2], 0.075 + offset[1], 0.06 - offset[0]]);
    close(after.out, [before.out[2], before.out[1], -before.out[0]]);
  });

  it('applies the turn and place of a room', () => {
    const moved: SiteLayout = { ...vt01, rooms: vt01.rooms.map((r) => (r.id === 'equipment' ? { ...r, at: [10, 0, 0], turn: 90 } : r)) };
    const laptop = good(partTransform(moved, catalog, 'laptop'));
    close(laptop.at, [-2.74, 0.755, -1]);
    close(roomToStation(moved, 'equipment', laptop)?.at ?? [0, 0, 0], [9, 0.755, 2.74]);
  });

  it('gives a reason instead of a place', () => {
    expect(portInRoom(vt01, catalog, 'hpa.A:No such')).toMatchObject({ ok: false, reason: { code: 'missing-port' } });
    expect(portInRoom(vt01, catalog, 'hpa.Z:RF output (J2)')).toMatchObject({ ok: false, reason: { code: 'unknown-part', subject: 'hpa.Z' } });
    expect(portInRoom(vt01, catalog, '@data')).toMatchObject({ ok: false, reason: { code: 'outside-end' } });
  });
});

describe('checking a layout', () => {
  const codes = (change: (l: any) => void): string[] => {
    const l = copy();
    change(l);

    return validate(l, catalog).map((p) => p.code);
  };

  it.each<[string, (l: any) => void, string]>([
    ['unknown-model', (l) => (l.items[0].model = 'nothing'), 'an unknown model'],
    ['unknown-model', (l) => (l.items[0].model = 'constructor'), 'a model named like a property of objects'],
    ['overlap', (l) => (l.racks[0].units.find((u: any) => u.part === 'hpa.A').u = 20), 'two units in one place'],
    ['outside-rack', (l) => (l.racks[0].units.find((u: any) => u.part === 'brush-panel.1').u = 42), 'a unit above the rack'],
    ['duplicate-part', (l) => (l.items[0].part = 'hpa.A'), 'a name used twice'],
    ['duplicate-id', (l) => (l.cables[1].id = l.cables[0].id), 'a cable id used twice'],
    ['missing-port', (l) => (l.cables[3].from = 'hpa.A:No such'), 'a cable to a connector that is not there'],
    ['missing-port', (l) => (l.cables.find((c: any) => c.to.startsWith('@buc.A:')).to = '@buc.A:No such'), 'the same outside'],
    ['unknown-outside', (l) => (l.cables[0].from = '@nowhere'), 'an end outside that is not listed'],
    ['unknown-part', (l) => (l.items.find((i: any) => i.on).on = 'nothing'), 'a thing on nothing'],
    ['loop', (l) => (l.items.find((i: any) => i.part === 'coffee-table').on = 'croissant'), 'two things on each other'],
    ['wrong-room', (l) => (l.items.find((i: any) => i.part === 'croissant').room = 'equipment'), 'a thing in another room than its table'],
    ['not-a-rack-unit', (l) => l.racks[1].units.push({ part: 'x', model: 'laptop', u: 0 }), 'a laptop in a rack'],
    ['unknown-room', (l) => (l.racks[1].room = 'attic'), 'a rack in no room'],
  ])('finds %s', (code, change) => {
    expect(codes(change)).toContain(code);
  });

  it('refuses a file of the wrong shape and says where', () => {
    const l = copy();
    l.racks[0].units[2].u = '38';
    l.cables[4].kind = 'rope';
    l.items = undefined;
    const parsed = parseLayout(l, catalog);
    expect(parsed.ok === false ? parsed.problems.map((p) => p.subject) : []).toEqual(['racks[0].units[2].u', 'items', 'cables[4].kind']);
    expect(parsed.ok === false ? explain(parsed.problems[0]) : '').toBe('racks[0].units[2].u must be a whole number');
    expect(parseLayout(null, catalog).ok).toBe(false);
  });
});

describe('editing', () => {
  it('knows what fits where, and why not', () => {
    const slots = freeSlots(vt01, catalog, 'rack-1', 'hpa');
    for (const u of slots) expect(canPlace(vt01, catalog, 'hpa', { rack: 'rack-1', u })).toEqual({ fit: 'free' });
    expect(freeSlots(vt01, catalog, 'rack-1', 'hpa', 'hpa.A')).toContain(19);
    expect(freeSlots(vt01, catalog, 'rack-2', 'hpa')).toContain(14);
    expect(freeSlots(vt01, catalog, 'rack-2', 'hpa')).not.toContain(15);
    expect(canPlace(vt01, catalog, 'hpa', { rack: 'rack-1', u: 17 })).toEqual({ fit: 'replaces', parts: ['hpa.A', 'hpa-power.A', 'hpa.B'] });
    expect(canPlace(vt01, catalog, 'hpa', { rack: 'rack-1', u: 40 })).toMatchObject({ fit: 'refused', reason: { code: 'outside-rack' } });
    expect(canPlace(vt01, catalog, 'laptop', { rack: 'rack-1', u: 0 })).toMatchObject({ fit: 'refused', reason: { code: 'not-a-rack-unit' } });
  });

  it('moves a unit to another rack and room with what stands on it', () => {
    const far: SiteLayout = {
      ...vt01,
      racks: vt01.racks.map((r) => (r.id === 'rack-4' ? { ...r, room: 'operations' } : r)),
      items: vt01.items.map((i) => (i.on === 'rack-4' ? { ...i, room: 'operations' } : i)),
    };
    expect(errors(far)).toEqual([]);
    const { layout } = good(moveUnit(far, catalog, 'filter-shelf', { rack: 'rack-4', u: 20 }));
    expect(errors(layout)).toEqual([]);
    expect(good(partTransform(layout, catalog, 'if-filter'))).toMatchObject({ room: 'operations' });
    expect(layout.cables).toBe(far.cables);
  });

  it('refuses to move a unit onto another and names it', () => {
    expect(bad(moveUnit(vt01, catalog, 'acu', { rack: 'rack-1', u: 37 }))).toEqual({ code: 'overlap', subject: 'acu', where: 'rack-1', parts: ['ref-switch', 'if-hybrid'] });
    expect(bad(moveUnit(vt01, catalog, 'laptop', { rack: 'rack-1', u: 37 }))).toMatchObject({ code: 'not-a-rack-unit' });
  });

  it('swaps neighbors of different heights within the space they fill', () => {
    const { layout } = good(swapUnits(vt01, catalog, 'hpa.A', 'hpa-power.A'));
    expect([slot(layout, 'hpa.A'), slot(layout, 'hpa-power.A')]).toEqual([
      ['rack-1', 18],
      ['rack-1', 21],
    ]);
    expect(errors(layout)).toEqual([]);
  });

  it('swaps units of two racks, and refuses when one does not fit', () => {
    const { layout } = good(swapUnits(vt01, catalog, 'gpsdo.A', 'blank-1u.R3-1'));
    expect([slot(layout, 'gpsdo.A'), slot(layout, 'blank-1u.R3-1')]).toEqual([
      ['rack-3', 34],
      ['rack-1', 40],
    ]);
    expect(bad(swapUnits(vt01, catalog, 'hpa.A', 'gpsdo.B'))).toMatchObject({ code: 'overlap' });
  });

  it('adds a unit under a name of its own', () => {
    const { layout, part } = good(addUnit(vt01, catalog, 'gpsdo', { rack: 'rack-3', u: 40 }));
    expect([part, slot(layout, part)]).toEqual(['gpsdo.2', ['rack-3', 40]]);
    expect(errors(layout)).toEqual([]);
  });

  it('keeps the cables that fit when another model takes the place of a unit, and lists the others', () => {
    const same = good(replaceUnit(vt01, catalog, 'gpsdo.A', 'gpsdo'));
    expect([same.cables, same.trouble, slot(same.layout, same.part)]).toEqual([[], [], slot(vt01, 'gpsdo.A')]);
    expect(cablesOf(same.layout, same.part)).toHaveLength(cablesOf(vt01, 'gpsdo.A').length);
    const other = good(replaceUnit(vt01, catalog, 'gpsdo.A', 'blank-1u'));
    expect(other.cables).toEqual(cablesOf(vt01, 'gpsdo.A'));
    expect(other.trouble).toHaveLength(other.cables.length);
    expect(errors(other.layout)).toEqual([]);
  });

  it('lists the cables and things that go with a removed unit', () => {
    const { layout, cables, items } = good(removeUnit(vt01, catalog, 'filter-shelf'));
    expect(items.map((i) => i.part)).toEqual(['if-filter', 'notch-filter']);
    expect(cables).toHaveLength(3);
    expect(layout.cables).toHaveLength(172);
    expect(errors(layout)).toEqual([]);
    expect(good(removeUnit(vt01, catalog, 'hpa.A')).cables).toEqual(cablesOf(vt01, 'hpa.A'));
  });

  it('moves a thing, carries what is on it, and refuses a loop', () => {
    const { layout } = good(moveItem(vt01, 'coffee-table', { at: [1, 0.008, 0], room: 'equipment' }));
    expect(good(partTransform(layout, catalog, 'croissant')).room).toBe('equipment');
    expect(errors(layout)).toEqual([]);
    expect(bad(moveItem(vt01, 'coffee-table', { on: 'croissant' }))).toMatchObject({ code: 'loop' });
    expect(bad(moveItem(vt01, 'croissant', { on: 'nothing' }))).toMatchObject({ code: 'unknown-part' });
    expect(bad(moveItem(vt01, 'croissant', { at: [Number.NaN, 0, 0] }))).toMatchObject({ code: 'bad-shape' });
    expect(findPart(good(moveItem(vt01, 'croissant', { on: null })).layout, 'croissant')).not.toHaveProperty('item.on');
  });

  it.each<[string, () => Edit]>([
    ['moveUnit in a rack', () => moveUnit(vt01, catalog, 'gpsdo.R2', { rack: 'rack-2', u: 14 })],
    ['moveUnit to another rack', () => moveUnit(vt01, catalog, 'gpsdo.A', { rack: 'rack-2', u: 14 })],
    ['swapUnits', () => swapUnits(vt01, catalog, 'tx-modem.1', 'rx-modem.B')],
    ['addUnit', () => addUnit(vt01, catalog, 'blank-2u', { rack: 'rack-2', u: 14 }, '#ffffff')],
    ['removeUnit', () => removeUnit(vt01, catalog, 'net-switch.A')],
    ['replaceUnit', () => replaceUnit(vt01, catalog, 'gpsdo.A', 'blank-1u')],
    ['addRoute', () => addRoute(vt01, catalog, { ...vt01.routes[0], id: 'second' })],
    ['moveRoute', () => moveRoute(vt01, catalog, 'ladder', { by: [0, -0.1, 0] })],
    ['removeRoute', () => removeRoute(vt01, 'tray')],
    ['moveItem', () => moveItem(vt01, 'spectrum-analyzer', { at: [-2, 0.8555, -1.02], rot: [0, 5, 0] })],
  ])('undoes and redoes %s', (_, edit) => {
    const { layout } = good(edit());
    expect(layout).not.toEqual(vt01);
    expect(errors(layout)).toEqual([]);
    const after = record(startHistory(vt01), layout);
    const back = undo(after);
    expect(back.now).toEqual(copy());
    expect(redo(back)).toEqual(after);
    expect(record(back, vt01)).toBe(back);
    expect(record(back, layout).future).toEqual([]);
    expect(undo(startHistory(vt01)).now).toBe(vt01);
  });
});
