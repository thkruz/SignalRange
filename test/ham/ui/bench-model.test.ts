// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { s03Station } from '../../../src/campaigns/ham-sdr/tech/s03-station';
import { s07Station } from '../../../src/campaigns/ham-sdr/tech/s07-station';
import type { HamStationConfig } from '../../../src/ham/ham-station-config';
import { type HamAction, HamStationManager } from '../../../src/ham/ham-station-manager';
import { type BenchEvent, BenchModel, portKey } from '../../../src/ham/ui/bench/bench-model';
import type { PanelContext } from '../../../src/ham/ui/station-panel';
import { baseConfig, harness } from '../manager/harness';
import { BUILD, bareBench } from '../station/build-fixture';

function bench(cfg: HamStationConfig = bareBench().cfg) {
  const h = harness(cfg);
  const acts: HamAction[] = [];
  const said: string[] = [];
  const events: BenchEvent[] = [];
  const ctx: PanelContext = {
    manager: h.m,
    act: (a) => {
      acts.push(a);

      return h.m.act(a);
    },
    feedback: (msg) => {
      said.push(msg);
    },
    journal: [],
  };
  const model = new BenchModel(ctx);
  model.on((e) => events.push(e));
  model.sync();

  return { m: h.m, model, acts, said, events };
}

const SDR_ANT = { deviceId: 'sdr', portId: 'ant' };
const USB = 'sdr.usb~laptop.usb1';

afterEach(() => HamStationManager.destroy());

describe('bench model', () => {
  it('runs without a DOM', () => {
    expect(typeof document).toBe('undefined');
    expect(bench().model.things().length).toBeGreaterThan(0);
  });

  it('lists each thing with its name, place, connections, actions and state', () => {
    const { model } = bench();
    const laptop = model.thing('laptop');
    expect(laptop).toMatchObject({ name: 'Laptop', what: 'part', connections: [USB], state: 'on', selected: false });
    expect(laptop?.place.location).toBe('bench');
    expect(laptop?.actions.map((a) => a.id)).toEqual(expect.arrayContaining(['inspect', 'power', 'program:signalbench']));
    // The receiver hangs off the laptop it is plugged straight into, and has no switch of its own
    const sdr = model.thing('sdr');
    expect(sdr?.place.on).toBe('laptop');
    expect(sdr?.actions.map((a) => a.id)).toContain('unplug');
    expect(sdr?.actions.map((a) => a.id)).not.toContain('power');
    expect(model.links()).toMatchObject([{ id: USB, seated: true, looseKnown: false }]);
  });

  it('drops the note about a loose battery pack once the pack is repaired (#547)', () => {
    const { model } = bench(structuredClone(s03Station));
    model.run('ht', 'inspect');
    expect(model.thing('ht')?.clue).toContain('not clicked into the radio');
    const repair = model.thing('ht')?.actions.find((x) => x.id.startsWith('repair'));
    expect(repair?.run()?.ok).toBe(true);
    expect(model.thing('ht')?.clue).toBeNull();
  });

  it('counts switching a thing off in the close view as a look at it without power (#551)', () => {
    const { model, m } = bench(structuredClone(s07Station));
    const looks = (): unknown[] => m.events('inspect:psu').map((e) => e.data?.energized);
    model.run('psu', 'inspect');
    expect(looks()).toEqual([true]);
    expect(model.run('psu', 'power')?.ok).toBe(true);
    expect(looks()).toEqual([true, false]);
  });

  it('does not count switching a thing off that the player has not looked at', () => {
    const { model, m } = bench(structuredClone(s07Station));
    model.run('psu', 'power');
    expect(m.events('inspect:psu')).toHaveLength(0);
  });

  it('unplugs a part, plugs it back in, and undoes', () => {
    const { model, m, events } = bench();
    events.length = 0;
    expect(model.run('sdr', 'unplug')?.ok).toBe(true);
    expect(m.connections()).toHaveLength(0);
    expect(model.thing('sdr')?.connections).toEqual([]);
    expect(events.some((e) => e.type === 'changed')).toBe(true);

    model.clickConnector({ deviceId: 'sdr', portId: 'usb' });
    expect(model.held?.plug).toEqual({ deviceId: 'sdr', portId: 'usb' });
    model.clickConnector({ deviceId: 'laptop', portId: 'usb1' });
    expect(model.held).toBeNull();
    expect(m.connections()).toHaveLength(1);
    expect(model.selection?.kind).toBe('conn');

    model.undo();
    expect(m.connections()).toHaveLength(0);
    model.undo();
    expect(m.connectionAt('sdr', 'usb')).toBeTruthy();
  });

  it('refuses a connector the plug does not fit, with the reason, and changes nothing', () => {
    const { model, m, said } = bench();
    const held = model.hold(SDR_ANT);
    if (!held) throw new Error('nothing in the hand');
    const usb = { deviceId: 'laptop', portId: 'usb2' };
    const target = model.targets(held).get(portKey(usb.deviceId, usb.portId));
    const reason = target?.plan.ok === false ? target.plan.reason : '';
    expect(reason).not.toBe('');

    const r = model.link(held, usb);
    expect(r).toMatchObject({ ok: false, message: reason });
    expect(said).toContain(reason);
    expect(model.lastSaid).toBe(reason);
    expect(m.connections()).toHaveLength(1);
    expect(model.undoDepth).toBe(0);
  });

  it('lays a cable from the shelf parts and puts it away again', () => {
    const { model, m } = bench();
    const id = String(model.addPart('vertical', null).data?.deviceId);
    const held = model.hold(SDR_ANT);
    if (!held) throw new Error('nothing in the hand');
    const to = model.connectors().find((c) => c.ref.deviceId === id);
    if (!to) throw new Error('no connector');
    expect(model.link(held, to.ref)).toMatchObject({ ok: true });
    const [cable] = model.cables();
    expect(model.thing(cable.coaxId)?.what).toBe('cable');
    expect(model.selection).toEqual({ kind: 'device', id: cable.coaxId });
    expect(model.putAway(cable.coaxId).ok).toBe(true);
    expect(model.cables()).toHaveLength(0);
    expect(m.connectionAt('sdr', 'ant')).toBeFalsy();
  });

  it('turns a control through the station and reports the change', () => {
    const { model, m, acts, events } = bench();
    events.length = 0;
    expect(model.use({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 146.52 } }).ok).toBe(true);
    expect(m.radio('sdr')?.vfoMHz).toBeCloseTo(146.52, 6);
    expect(acts).toHaveLength(1);

    expect(model.run('laptop', 'power')?.ok).toBe(true);
    expect(model.thing('laptop')?.state).toBe('switched off');
    expect(events.filter((e) => e.type === 'changed').length).toBeGreaterThan(0);
  });

  it('picks up an instrument, takes a reading and keeps what a test found', () => {
    const { model, events } = bench(baseConfig());
    events.length = 0;
    // No multimeter on this bench: the toolbox one is offered on what it measures
    model.run('psu', 'tool:meter');
    expect(events).toContainEqual({ type: 'open', what: 'tool', id: 'meter', deviceId: 'psu' });

    for (const c of model.thing('mob-coax')?.connections ?? []) model.run(c, 'disconnect');
    const r = model.run('mob-coax', 'dctest');
    if (!r?.ok) throw new Error(r?.message);
    expect(model.thing('mob-coax')?.clue).toBe(r.message);
  });

  it('says a connection is loose only after it was inspected', () => {
    const cfg = baseConfig();
    const first = cfg.connections?.[0];
    if (!first?.id) throw new Error('no connection');
    first.seated = false;
    const { model } = bench(cfg);
    const link = () => model.links().find((l) => l.id === first.id);
    expect(link()).toMatchObject({ looseKnown: false, state: 'plugged in' });
    model.run(first.id, 'inspect');
    expect(link()).toMatchObject({ looseKnown: true, state: 'loose' });
    model.run(first.id, 'seat');
    expect(link()?.looseKnown).toBe(false);
  });

  it('follows a restored checkpoint: the old wiring is back, undo and the held plug are gone', () => {
    const { model, m, events } = bench();
    const saved = structuredClone(m.getState());
    model.run('sdr', 'unplug');
    model.clickConnector(SDR_ANT);
    expect(model.undoDepth).toBe(1);
    events.length = 0;

    m.restoreState(saved);
    expect(model.sync()).toBe(true);
    expect(events.some((e) => e.type === 'changed')).toBe(true);
    expect(model.thing('sdr')?.connections).toEqual([USB]);
    expect(model.undoDepth).toBe(0);
    expect(model.held).toBeNull();
    expect(model.sync()).toBe(false);
  });

  it('visits only the connectors that fit while a plug is held, and Escape puts it down', () => {
    const { model, events } = bench();
    model.run('sdr', 'unplug');
    const usb = { deviceId: 'sdr', portId: 'usb' };
    expect(model.handleKey({ key: 'Enter' }, { at: 'connector', ref: usb })).toBe(true);
    events.length = 0;
    expect(model.handleKey({ key: 'Tab' }, { at: 'connector', ref: usb })).toBe(true);
    const focus = events.find((e) => e.type === 'focus');
    expect(focus).toMatchObject({ focus: { at: 'connector', ref: { deviceId: 'laptop' } } });
    expect(model.handleGlobalKey({ key: 'Escape' }, true)).toBe(true);
    expect(model.busy).toBe(false);
    expect(model.keyboardOrder()[0]).toEqual({ at: 'device', id: 'laptop' });
  });

  it('sets a cable from its tag as one undo step', () => {
    const end = { family: 'UHF', gender: 'plug' } as const;
    const { model, m } = bench(
      baseConfig({
        devices: [
          { id: 'jumper', kind: 'coax', label: 'Jumper', location: 'bench', powered: true, coax: { type: 'rg58', length: 3, unit: 'm', endA: { ...end }, endB: { ...end } } },
        ],
        connections: [],
        build: BUILD,
      })
    );
    model.openTag('jumper');
    const len = { at: 'tag-length', coaxId: 'jumper' } as const;
    model.handleKey({ key: 'PageUp' }, len);
    model.handleKey({ key: 'PageUp' }, len);
    expect(model.cable('jumper')?.lengthM).toBeCloseTo(30, 1);
    expect(model.undoDepth).toBe(1);
    model.undo();
    expect((m.device('jumper')?.coax?.lengthFt ?? 0) * 0.3048).toBeCloseTo(3, 6);
  });
});
