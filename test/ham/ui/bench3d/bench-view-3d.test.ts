import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { s01Station } from '../../../../src/campaigns/ham-sdr/tech/s01-station';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { Bench3dStage } from '../../../../src/ham/ui/bench3d/bench-stage-3d';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { harness } from '../../manager/harness';

/** A level picture seen from straight above the bench: enough for a pointer to have a place on it */
const PICTURE = 1000;

beforeAll(() => {
  if (typeof PointerEvent === 'undefined') {
    class Fake extends MouseEvent {
      readonly pointerId: number;
      readonly pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? 'touch';
      }
    }
    vi.stubGlobal('PointerEvent', Fake);
  }
  Element.prototype.setPointerCapture ??= () => undefined;
});

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
  vi.restoreAllMocks();
});

async function bench(edit: (s: ReturnType<typeof structuredClone<typeof s01Station>>) => void = () => undefined) {
  const config = structuredClone(s01Station);
  edit(config);
  const { m } = harness(config);
  const place = await openPlace('shack');
  const ctx = { manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] };
  const view = new BenchView3d(ctx, place);
  const from: [number, number, number] = [...(view.sceneState().parts[0].at as [number, number, number])];
  vi.spyOn(Bench3dStage.getInstance(), 'pose').mockReturnValue({ from: [from[0], from[1] + 1, from[2]], yaw: 0, pitch: -Math.PI / 2, fov: 60 });
  vi.spyOn(view.el, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, width: PICTURE, height: PICTURE } as DOMRect);
  document.body.append(view.el);
  const model = view['model_'];
  const part = (sel: string): HTMLElement => {
    const el = document.createElement('div');
    el.className = 'pv-part';
    el.dataset.sel = sel;
    el.tabIndex = 0;
    view.el.append(el);

    return el;
  };
  const at = (id: string): { x: number; y: number } => view['space_'].where(id)!;

  return { m, view, model, part, at };
}

const send = (el: Element, type: string, pointerId: number, x: number, y: number): void => {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, clientX: x, clientY: y, button: 0, pointerType: 'touch' }));
};
const key = (el: Element, type: 'keydown' | 'keyup', name = 'ArrowLeft'): void => {
  el.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true }));
};

describe('dragging on the 3D bench', () => {
  it.each(['pointercancel', 'lostpointercapture'])('puts the part back and records nothing on %s', async (how) => {
    const { m, view, model, part, at } = await bench();
    const adapter = part('dev:sdr-adapter');
    const before = { where: at('sdr-adapter'), pin: model.pins.get('sdr-adapter'), links: m.connections().length, undo: model.undoDepth };
    send(adapter, 'pointerdown', 7, 500, 500);
    send(adapter, 'pointermove', 7, 800, 500);
    expect(at('sdr-adapter')).not.toEqual(before.where);
    send(view.el, how, 7, 800, 500);

    expect(at('sdr-adapter')).toEqual(before.where);
    expect(model.pins.get('sdr-adapter')).toEqual(before.pin);
    expect(model.unseat).toBeNull();
    expect(m.connections().length).toBe(before.links);
    expect(model.undoDepth).toBe(before.undo);
    view.dispose();
  });

  it('is neither ended nor steered by another pointer', async () => {
    const { view, part, at } = await bench();
    const laptop = part('dev:laptop');
    send(laptop, 'pointerdown', 1, 500, 500);
    send(laptop, 'pointermove', 1, 560, 500);
    const where = at('laptop');
    send(laptop, 'pointerdown', 2, 100, 100);
    send(laptop, 'pointermove', 2, 900, 900);
    send(laptop, 'pointerup', 2, 900, 900);
    expect(at('laptop')).toEqual(where);
    expect(view.busy).toBe(true);
    send(laptop, 'pointerup', 1, 560, 500);
    expect(view.busy).toBe(false);
    view.dispose();
  });
});

describe('arrow keys on the 3D bench', () => {
  const free = (s: Parameters<Parameters<typeof bench>[0] & object>[0]): void => {
    s.build = { parts: [], limits: { maxDevices: 8, minCoaxM: 0.5, maxCoaxM: 100 }, coaxTypes: ['rg58'], lengthPresetsM: [3] };
  };

  it('records one undo step per key-up and undoes it', async () => {
    const { view, model, part, at } = await bench(free);
    const laptop = part('dev:laptop');
    const before = at('laptop');
    const depth = model.undoDepth;
    for (let i = 0; i < 4; i++) key(laptop, 'keydown');
    expect(model.undoDepth).toBe(depth);
    key(laptop, 'keyup');
    expect(model.undoDepth).toBe(depth + 1);
    view.undo();
    expect(at('laptop').x).toBeCloseTo(before.x, 5);
    view.dispose();
  });

  it('moves four times as far with Shift', async () => {
    const { view, part, at } = await bench(free);
    const laptop = part('dev:laptop');
    const start = at('laptop').x;
    key(laptop, 'keydown');
    const small = start - at('laptop').x;
    laptop.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    expect(start - small - at('laptop').x).toBeCloseTo(small * 4, 5);
    view.dispose();
  });

  it('settles the part off the one it was moved into, as a drag does', async () => {
    const { view, part, at } = await bench(free);
    const laptop = part('dev:laptop');
    const sdr = at('sdr');
    for (let i = 0; i < 300 && Math.hypot(at('laptop').x - sdr.x, at('laptop').y - at('sdr').y) > 0.02; i++) {
      key(laptop, 'keydown', at('laptop').x > sdr.x + 0.005 ? 'ArrowLeft' : at('laptop').x < sdr.x - 0.005 ? 'ArrowRight' : at('laptop').y > sdr.y ? 'ArrowUp' : 'ArrowDown');
    }
    const overlapped = Math.hypot(at('laptop').x - sdr.x, at('laptop').y - sdr.y);
    key(laptop, 'keyup');
    expect(Math.hypot(at('laptop').x - sdr.x, at('laptop').y - sdr.y)).toBeGreaterThan(overlapped + 0.05);
    view.dispose();
  });
});

describe('the antenna and the receiver', () => {
  it('are set down far enough apart for the cable to pass the antenna box', async () => {
    const { view, model, at } = await bench();
    const plug = view['space_'].jackOf({ deviceId: 'sdr', portId: 'ant' })!.at;
    const antenna = model.devices().find((d) => d.kind === 'antenna')!.id;
    model.move(antenna, { x: plug[0] + 0.06, y: plug[2] + 0.02 });
    view.render();
    model.dropPart({ id: antenna, from: null, seat: null, pulled: false, mate: null });
    view.render();

    expect(Math.hypot(at(antenna).x - plug[0], at(antenna).y - plug[2])).toBeGreaterThanOrEqual(0.149);
    view.dispose();
  });
});

describe('where parts stand', () => {
  it('is remembered by the next view of the same station', async () => {
    const { m, view, part, at } = await bench();
    const laptop = part('dev:laptop');
    key(laptop, 'keydown');
    key(laptop, 'keyup');
    const moved = at('laptop');
    view.dispose();
    const next = new BenchView3d({ manager: m, act: (a) => m.act(a), feedback: () => undefined, journal: [] }, await openPlace('shack'));
    expect(next['space_'].where('laptop')).toEqual(moved);
    next.dispose();
  });
});

describe('Escape with a plug in hand on the 3D bench', () => {
  const press = (target: Element): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    target.dispatchEvent(e);

    return e;
  };

  it('puts the plug down before a docked window sees the key, and leaves the next press alone', async () => {
    const seen: string[] = [];
    // Registered before the bench, as a window opened earlier is
    const windowKey = (): void => void seen.push('window');
    document.addEventListener('keydown', windowKey);
    const { view, model } = await bench();
    view.el.getClientRects = () => [{}] as unknown as DOMRectList;
    model.clickConnector({ deviceId: 'sdr', portId: 'usb' });
    expect(model.held).not.toBeNull();

    expect(press(document.body).defaultPrevented).toBe(true);
    expect(model.held).toBeNull();
    expect(seen).toEqual([]);

    expect(press(document.body).defaultPrevented).toBe(false);
    expect(seen).toEqual(['window']);
    document.removeEventListener('keydown', windowKey);
    view.dispose();
  });

  it('leaves the key to a control outside the bench', async () => {
    const { view, model } = await bench();
    view.el.getClientRects = () => [{}] as unknown as DOMRectList;
    model.clickConnector({ deviceId: 'sdr', portId: 'usb' });
    const outside = document.body.appendChild(document.createElement('button'));

    expect(press(outside).defaultPrevented).toBe(false);
    expect(model.held).not.toBeNull();
    view.dispose();
  });
});

describe('something opens over the bench during a press', () => {
  const cover = (): HTMLElement => document.body.appendChild(document.createElement('div'));

  it('ends the press on a release over it, so a later move drags nothing', async () => {
    const { view, part, at } = await bench();
    const adapter = part('dev:sdr-adapter');
    const before = at('sdr-adapter');
    send(adapter, 'pointerdown', 7, 500, 500);
    send(cover(), 'pointerup', 7, 500, 500);
    send(adapter, 'pointermove', 7, 800, 500);

    expect(at('sdr-adapter')).toEqual(before);
    expect(view.el.classList.contains('is-moving-part')).toBe(false);
  });

  it('still drags the part when the moves and the release are over it', async () => {
    const { view, part, at } = await bench();
    const before = at('sdr-adapter');
    send(part('dev:sdr-adapter'), 'pointerdown', 7, 500, 500);
    const over = cover();
    send(over, 'pointermove', 7, 800, 500);
    expect(view.el.classList.contains('is-moving-part')).toBe(true);
    send(over, 'pointerup', 7, 800, 500);

    expect(view.el.classList.contains('is-moving-part')).toBe(false);
    expect(at('sdr-adapter')).not.toEqual(before);
  });
});

describe('keys of the 3D bench', () => {
  const press = (el: Element, name: string, init: KeyboardEventInit = {}): boolean =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));
  const shown = (view: BenchView3d): void => {
    vi.spyOn(view.el, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  };

  it('U unplugs the part that has the keyboard', async () => {
    const { m, view, model, part } = await bench();
    shown(view);
    const id = [...model.seats().keys()][0];
    const joined = m.connections().length;
    press(part(`dev:${id}`), 'u');
    expect(m.connections().length).toBe(joined - 1);
    view.dispose();
  });

  it('leaves the keys to a field, a dialog and a disposed bench', async () => {
    const { m, view, model, part } = await bench();
    shown(view);
    const id = [...model.seats().keys()][0];
    const joined = m.connections().length;
    const field = view.el.appendChild(document.createElement('input'));
    press(field, 'u');
    const dialog = document.body.appendChild(document.createElement('dialog'));
    dialog.open = true;
    press(part(`dev:${id}`), 'u');
    dialog.remove();
    view.dispose();
    press(part(`dev:${id}`), 'u');
    expect(m.connections().length).toBe(joined);
  });

  it('Delete, A and Ctrl+Z do what the buttons do on a bench that can be built on', async () => {
    const { view, model } = await bench();
    shown(view);
    const away = vi.spyOn(model, 'putAway');
    const open = vi.spyOn(model, 'setShelfOpen');
    const undo = vi.spyOn(model, 'undo').mockImplementation(() => undefined);
    const el = document.createElement('div');
    el.className = 'pv-part';
    el.dataset.sel = 'dev:sdr-adapter';
    view.el.append(el);
    vi.spyOn(model, 'build', 'get').mockReturnValue({} as NonNullable<typeof model.build>);
    away.mockReturnValue({ ok: true, message: '' });
    open.mockImplementation(() => undefined);
    press(el, 'Delete');
    press(document.body, 'a');
    press(el, 'z', { ctrlKey: true });

    expect(away).toHaveBeenCalledWith('sdr-adapter');
    expect(open).toHaveBeenCalledWith(true, true);
    expect(undo).toHaveBeenCalledOnce();
    view.dispose();
  });
});

describe('Escape with a window over the bench', () => {
  it('leaves the press to the window before the view steps back', async () => {
    const { view } = await bench();
    vi.spyOn(view.el, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    view['spot_'] = 'away';
    const box = document.body.appendChild(document.createElement('div'));
    box.className = 'draggable-box';
    vi.spyOn(box, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    const first = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(first);
    expect(first.defaultPrevented).toBe(false);
    box.remove();
    const second = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(second);

    expect(second.defaultPrevented).toBe(true);
    view.dispose();
  });

  it('steps back at once when the open window is docked beside the bench', async () => {
    const { view } = await bench();
    vi.spyOn(view.el, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    view['spot_'] = 'away';
    const box = document.body.appendChild(document.createElement('div'));
    box.className = 'draggable-box is-docked-left';
    vi.spyOn(box, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    const press = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(press);
    box.remove();

    expect(press.defaultPrevented).toBe(true);
    view.dispose();
  });
});

describe('a part that plugs straight in', () => {
  it('says which part to move when its connector is picked up', async () => {
    const { m, view, model } = await bench();
    for (const c of m.connections().filter((x) => x.a.portId === 'usb' || x.b.portId === 'usb')) m.act({ type: 'disconnect', connectionId: c.id });
    model.sync();
    const said = vi.spyOn(model, 'announce');
    view['click_']({ deviceId: 'sdr', portId: 'usb' });

    expect(said).toHaveBeenLastCalledWith('That plugs straight in. Drag the USB SDR receiver to the laptop.');
    view.dispose();
  });
});

describe('dragging from connector to connector', () => {
  const build = (s: Parameters<Parameters<typeof bench>[0] & object>[0]): void => {
    s.build = { parts: [], limits: { maxDevices: 8, minCoaxM: 0.5, maxCoaxM: 100 }, coaxTypes: ['rg58'], lengthPresetsM: [3] };
  };
  const coax = 'fixed:pulled';
  type Set3 = Awaited<ReturnType<typeof bench>>;
  /** Where a connector is in the picture, seen from straight above */
  const px = ({ view }: Set3, deviceId: string, portId: string): [number, number] => {
    const jack = view['space_'].jackOf({ deviceId, portId })!;
    const { from, fov } = Bench3dStage.getInstance().pose()!;
    const k = Math.tan((fov * Math.PI) / 360) * (from[1] - jack.at[1]);

    return [((jack.at[0] - from[0]) / k + 1) * (PICTURE / 2), ((jack.at[2] - from[2]) / k + 1) * (PICTURE / 2)];
  };
  /** The jumper is off the adapter and the antenna, so both have a free jack */
  const open = async (): Promise<Set3> => {
    const all = await bench(build);
    for (const c of all.m.connections().filter((x) => x.a.deviceId === 'sdr-coax' || x.b.deviceId === 'sdr-coax')) all.m.act({ type: 'disconnect', connectionId: c.id });
    all.view.render();

    return all;
  };
  const cableOf = ({ view }: Set3) => view.sceneState().cables.find((c) => c.id === coax);

  it('shows a cable at the pointer, takes it into a connector it fits and lays it as two clicks do', async () => {
    const clicks = await open();
    clicks.view.clickPort('sdr-adapter', 'b');
    clicks.view.clickPort('sdr-ant', 'in');
    const wanted = clicks.m.connections().map((c) => [c.a.deviceId, c.b.deviceId]);
    clicks.view.dispose();
    HamStationManager.destroy();

    const all = await open();
    const { m, view, model, part } = all;
    const undo = model.undoDepth;
    const jack = part('port:sdr-adapter:b');
    const target = part('port:sdr-ant:in');
    const [x, y] = px(all, 'sdr-adapter', 'b');
    const [tx, ty] = px(all, 'sdr-ant', 'in');
    const lay = vi.spyOn(view as unknown as { lay_: () => void }, 'lay_');
    send(jack, 'pointerdown', 7, x, y);
    send(jack, 'pointermove', 7, x + 2, y + 2);
    expect(cableOf(all)).toBeUndefined();
    send(jack, 'pointermove', 7, 120, 900);
    expect(cableOf(all)?.plugs).toHaveLength(2);
    expect(target.dataset.aim).toBeUndefined();
    send(jack, 'pointermove', 7, tx, ty);
    expect(cableOf(all)?.plugs[1].at).toEqual(view['space_'].jackOf({ deviceId: 'sdr-ant', portId: 'in' })?.at);
    expect(target.dataset.aim).toBe('yes');
    expect(lay).not.toHaveBeenCalled();
    send(view.el, 'pointerup', 7, tx, ty);

    expect(cableOf(all)).toBeUndefined();
    expect(target.dataset.aim).toBeUndefined();
    expect(lay).toHaveBeenCalled();
    expect(m.connections().map((c) => [c.a.deviceId, c.b.deviceId])).toEqual(wanted);
    expect(model.undoDepth).toBe(undo + 1);
    expect(model.held).toBeNull();
    view.dispose();
  });

  it.each(['pointerup', 'pointercancel', 'Escape'])('leaves no trace when it ends in the air by %s', async (how) => {
    const all = await open();
    const { m, view, model, part } = all;
    vi.spyOn(view.el, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    const said = vi.spyOn(model, 'announce');
    const seen = (): string => JSON.stringify([m.connections(), m.devices(), [...model.pins], [...model.loose], model.undoDepth, model.held, view.sceneState().parts]);
    const before = seen();
    const jack = part('port:sdr-adapter:b');
    const [x, y] = px(all, 'sdr-adapter', 'b');
    send(jack, 'pointerdown', 7, x, y);
    send(jack, 'pointermove', 7, 120, 900);
    expect(cableOf(all)).toBeDefined();
    if (how === 'Escape') document.body.dispatchEvent(new KeyboardEvent('keydown', { key: how, bubbles: true, cancelable: true }));
    else send(view.el, how, 7, 120, 900);

    expect(cableOf(all)).toBeUndefined();
    expect(seen()).toBe(before);
    expect(said).not.toHaveBeenCalled();
    expect(view.busy).toBe(false);
    view.dispose();
  });

  it('says why a connector does not take it, and lays nothing there', async () => {
    const all = await open();
    const { m, view, model, part } = all;
    const jack = part('port:sdr-adapter:b');
    const wrong = part('port:laptop:usb2');
    const links = m.connections().length;
    const said = vi.spyOn(model, 'announce');
    const [x, y] = px(all, 'sdr-adapter', 'b');
    const [tx, ty] = px(all, 'laptop', 'usb2');
    send(jack, 'pointerdown', 7, x, y);
    send(jack, 'pointermove', 7, tx, ty);
    expect(wrong.dataset.aim).toBe('no');
    expect(view.el.querySelector('.ham-bench3d-aim')?.textContent).toContain('does not fit');
    send(view.el, 'pointerup', 7, tx, ty);

    expect(m.connections()).toHaveLength(links);
    expect(said).toHaveBeenLastCalledWith(expect.stringContaining('does not fit'));
    expect(view.el.querySelector('.ham-bench3d-aim')).toBeNull();
    view.dispose();
  });

  it('moves the part when its connector only goes straight into another part', async () => {
    const { m, view, part, at } = await bench();
    for (const c of m.connections().filter((x) => x.a.portId === 'usb' || x.b.portId === 'usb')) m.act({ type: 'disconnect', connectionId: c.id });
    view.render();
    const before = at('sdr');
    send(part('port:sdr:usb'), 'pointerdown', 7, 500, 500);
    send(view.el, 'pointermove', 7, 600, 600);

    expect(at('sdr')).not.toEqual(before);
    expect(view.sceneState().cables.some((c) => c.id === coax)).toBe(false);
    view.dispose();
  });

  it('brings a loose cable end along in the air and leaves it where it is let go', async () => {
    const all = await open();
    const { view, model, part } = all;
    const end = part('port:sdr-coax:a');
    send(end, 'pointerdown', 7, 500, 500);
    send(end, 'pointermove', 7, 420, 800);
    const plug = view.sceneState().cables.find((c) => c.id === 'sdr-coax')?.plugs[0];
    expect(plug?.at[1]).toBeGreaterThan(view['space_'].height + 0.03);
    expect(cableOf(all)).toBeUndefined();
    expect(model.loose.get('sdr-coax:a')).toBeUndefined();
    send(view.el, 'pointerup', 7, 420, 800);

    expect(model.loose.get('sdr-coax:a')).toBeDefined();
    view.dispose();
  });

  it('puts every part back where it was after a part is selected and a plug is put down', async () => {
    const all = await open();
    const { view } = all;
    const layout = (): string => JSON.stringify([view.sceneState().parts, view.sceneState().jacks]);
    const before = layout();
    view.select({ kind: 'device', id: 'laptop' });
    expect(layout()).toBe(before);
    view.clickPort('sdr-adapter', 'b');
    expect(layout()).toBe(before);
    view.clickPort('sdr-adapter', 'b');
    expect(layout()).toBe(before);
    view.dispose();
  });
});
