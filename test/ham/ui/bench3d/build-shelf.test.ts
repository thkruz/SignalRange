import { afterEach, describe, expect, it } from 'vitest';
import { hamSdrSandboxData } from '../../../../src/campaigns/ham-sdr/sandbox';
import { OPEN_BENCH_BUILD } from '../../../../src/experiments/open-bench-antennas';
import type { HamStationConfig } from '../../../../src/ham/ham-station-config';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { BenchHost } from '../../../../src/ham/ui/bench3d/bench-host';
import { portPick } from '../../../../src/ham/ui/bench3d/bench-layout-3d';
import { modelsToLoad } from '../../../../src/ham/ui/bench3d/bench-scene-3d';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { ANTENNA_KIT } from '../../../../src/ham/ui/bench3d/sdr-parts';
import type { PanelContext } from '../../../../src/ham/ui/station-panel';
import { baseConfig, harness } from '../../manager/harness';
import { BUILD } from '../../station/build-fixture';

const end = { family: 'UHF', gender: 'plug' } as const;

function setup() {
  const h = harness(
    baseConfig({
      devices: [
        { id: 'jumper', kind: 'coax', label: 'Jumper', location: 'bench', powered: true, coax: { type: 'rg58', length: 10, unit: 'ft', endA: { ...end }, endB: { ...end } } },
      ],
      connections: [],
      build: BUILD,
    })
  );
  const ctx: PanelContext = { manager: h.m, act: (a) => h.m.act(a), feedback: () => undefined, journal: [] };

  return { h, ctx };
}

afterEach(() => {
  HamStationManager.destroy();
  document.body.replaceChildren();
});

describe('parts shelf under the 3D bench', () => {
  it('takes a part out, sets a cable, puts it away and undoes', async () => {
    const { h, ctx } = setup();
    const view = new BenchView3d(ctx, await openPlace('shack'));
    document.body.append(view.el);
    view.render();
    const $ = <T extends HTMLElement>(id: string): T => view.el.querySelector<T>(`[data-testid="${id}"]`)!;
    const part = BUILD.parts[0];
    const count = h.m.devices().length;

    $(`ham-bench-part-${part.partId}`).click();
    expect(h.m.devices().length).toBe(count + 1);
    $<HTMLButtonElement>('ham-build-undo').click();
    expect(h.m.devices().length).toBe(count);

    const len = $<HTMLInputElement>('ham-bench-tag-len-jumper');
    len.value = '20';
    len.dispatchEvent(new Event('change'));
    expect(h.m.device('jumper')?.coax?.lengthFt).toBeCloseTo(20 / 0.3048, 6);

    $(`ham-bench-part-${part.partId}`).click();
    const added = h.m.devices().find((d) => d.kind === 'antenna')!.id;
    $(`ham-build-away-${added}`).click();
    expect(view.el.querySelector(`[data-testid="ham-build-away-${added}"]`)).toBeNull();
    view.dispose();
  });
});

describe('a cable tag by keyboard', () => {
  it('"Change type or length" opens the list on that cable and leaves nothing held', async () => {
    const { h, ctx } = setup();
    const view = new BenchView3d(ctx, await openPlace('shack'));
    document.body.append(view.el);
    view.render();
    const model = view['model_'];
    const shelf = view.el.querySelector<HTMLDetailsElement>('[data-testid="ham-build"]')!;
    expect(shelf.open).toBe(false);

    model.run('jumper', 'tag');

    expect(shelf.open).toBe(true);
    const type = document.activeElement as HTMLSelectElement;
    expect(type.dataset.testid).toBe('ham-bench-tag-type-jumper');
    expect(model.openTagId).toBeNull();
    type.value = 'lmr400';
    type.dispatchEvent(new Event('change'));
    expect(h.m.device('jumper')?.coax?.type).toBe('lmr400');
    view.dispose();
  });
});

describe('a laid cable with a loose end', () => {
  it('offers the loose plug on the 3D bench, and picking it up and pressing a connector plugs it back', async () => {
    const h = harness(structuredClone(hamSdrSandboxData.settings.hamStation) as HamStationConfig);
    const ctx: PanelContext = { manager: h.m, act: (a) => h.m.act(a), feedback: () => undefined, journal: [] };
    const view = new BenchView3d(ctx, await openPlace('shack'));
    document.body.append(view.el);
    view.render();
    const model = view['model_'];
    view.el.querySelector<HTMLButtonElement>('[data-testid="ham-bench-part-vertical"]')!.click();
    const ant = h.m.devices().find((d) => d.kind === 'antenna' && d.id !== 'sdr-ant')!.id;
    h.m.act({ type: 'disconnect', connectionId: 'sdr-adp-coax' });
    const before = new Set(h.m.devices().map((d) => d.id));
    model.clickConnector({ deviceId: ant, portId: 'in' });
    model.clickConnector({ deviceId: 'sdr-adapter', portId: 'b' });
    const coax = h.m.devices().find((d) => d.kind === 'coax' && !before.has(d.id))!.id;
    const atAdapter = h.m.connectionAt('sdr-adapter', 'b')!;
    const side = atAdapter.a.deviceId === coax ? atAdapter.a.portId : atAdapter.b.portId;
    h.m.act({ type: 'disconnect', connectionId: atAdapter.id });
    view.render();
    expect(view['parts_']().map((p) => p.id)).toContain(portPick({ deviceId: coax, portId: side }));

    model.clickConnector({ deviceId: coax, portId: side });
    model.clickConnector({ deviceId: 'sdr-adapter', portId: 'b' });

    expect(h.m.connectionAt('sdr-adapter', 'b')).toBeDefined();
    expect(h.m.connectionAt(coax, side)).toBeDefined();
    view.dispose();
  });
});

describe('the sandbox on the 3D bench', () => {
  it('loads the model of every shelf part before it is taken out', async () => {
    const h = harness(structuredClone(hamSdrSandboxData.settings.hamStation) as HamStationConfig);
    const ctx: PanelContext = { manager: h.m, act: (a) => h.m.act(a), feedback: () => undefined, journal: [] };
    const view = new BenchView3d(ctx, await openPlace('shack'));
    document.body.append(view.el);
    view.render();
    const loaded = new Set(modelsToLoad(view.sceneState()));
    for (const part of h.m.config.build!.parts) view.el.querySelector<HTMLButtonElement>(`[data-testid="ham-bench-part-${part.partId}"]`)!.click();
    const drawn = view.sceneState().parts.flatMap((p) => (p.model.model && !p.model.isOutside && !p.model.dipole && p.model.model !== ANTENNA_KIT ? [p.model.model] : []));
    expect(drawn.length).toBeGreaterThan(5);
    expect(drawn.filter((m) => !loaded.has(m))).toEqual([]);
    view.dispose();
  });

  it('gives a place to every station device and every shelf part taken out', async () => {
    const h = harness(structuredClone(hamSdrSandboxData.settings.hamStation) as HamStationConfig);
    const ctx: PanelContext = { manager: h.m, act: (a) => h.m.act(a), feedback: () => undefined, journal: [] };
    const view = new BenchView3d(ctx, await openPlace('shack'));
    document.body.append(view.el);
    view.render();
    for (const part of h.m.config.build!.parts) view.el.querySelector<HTMLButtonElement>(`[data-testid="ham-bench-part-${part.partId}"]`)!.click();
    const placed = view.sceneState().parts.map((p) => p.id);
    const wanted = h.m
      .devices()
      .filter((d) => d.location === 'bench' && d.kind !== 'coax' && !d.spare && !d.removed)
      .map((d) => d.id);
    expect(wanted.length).toBeGreaterThan(2);
    expect(wanted.filter((id) => !placed.includes(id))).toEqual([]);
    view.dispose();
  });
});

describe('the second dongle of the open bench', () => {
  it('is the real dongle, with its adapter chain and the laptop port touching it', async () => {
    const config = structuredClone(hamSdrSandboxData.settings.hamStation) as HamStationConfig;
    const h = harness({ ...config, build: OPEN_BENCH_BUILD });
    const ctx: PanelContext = { manager: h.m, act: (a) => h.m.act(a), feedback: () => undefined, journal: [] };
    const view = new BenchView3d(ctx, await openPlace('shack'));
    document.body.append(view.el);
    view.render();
    const take = (partId: string): string => {
      const before = new Set(h.m.devices().map((d) => d.id));
      view.el.querySelector<HTMLButtonElement>(`[data-testid="ham-bench-part-${partId}"]`)!.click();

      return h.m.devices().find((d) => !before.has(d.id))!.id;
    };
    const [dongle, mcxSma, smaBnc, whip] = ['dongle-mcx', 'mcx-sma', 'sma-bnc', 'whip'].map(take);
    const chain = [
      [dongle, 'ant', mcxSma, 'a'],
      [mcxSma, 'b', smaBnc, 'a'],
      [smaBnc, 'b', whip, 'in'],
      [dongle, 'usb', 'laptop', 'usb2'],
    ];
    for (const [a, ap, b, bp] of chain) expect(h.m.act({ type: 'connect', a: { deviceId: a, portId: ap }, b: { deviceId: b, portId: bp } }).ok).toBe(true);
    view.render();

    const parts = view.sceneState().parts;
    const jack = (id: string, portId: string): number[] => {
      const part = parts.find((p) => p.id === id)!;
      const [x, y, z] = part.model.ports.get(portId)!.at;
      const yaw = (part.yaw * Math.PI) / 180;

      return [part.at[0] + x * Math.cos(yaw) + z * Math.sin(yaw), part.at[1] + y, part.at[2] - x * Math.sin(yaw) + z * Math.cos(yaw)];
    };
    const drawn = (id: string) => parts.find((p) => p.id === id)!.model;
    expect([dongle, mcxSma, smaBnc, whip].map((id) => drawn(id).model)).toEqual(['ham-mcx-dongle', 'ham-mcx-sma', 'sdr-sma-bnc', 'ham-bnc-whip']);
    expect(drawn(whip).rod).toBeUndefined();
    for (const [a, ap, b, bp] of chain) expect(Math.hypot(...jack(a, ap).map((v, i) => v - jack(b, bp)[i])), `${a}.${ap}`).toBeLessThan(0.001);
    view.dispose();
  });
});

describe('a browser without the 3D bench', () => {
  it('shows a status with "Try again" instead of a bench', () => {
    const { ctx } = setup();
    const host = new BenchHost(ctx, () => undefined);
    document.body.append(host.el);
    const status = host.el.querySelector('[data-testid="ham-bench3d-status"]');
    expect(status?.textContent).toContain('This browser cannot show 3D');
    expect(status?.textContent).toContain('WebGL 2');
    host.el.querySelector<HTMLButtonElement>('[data-testid="ham-bench3d-retry"]')!.click();
    expect(host.el.querySelectorAll('[data-testid="ham-bench3d-status"]')).toHaveLength(1);
    host.dispose();
  });
});
