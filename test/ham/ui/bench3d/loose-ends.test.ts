import { afterEach, describe, expect, it } from 'vitest';
import { hamSdrCampaignData } from '../../../../src/campaigns/ham-sdr/campaign-data';
import { hamSdrSandboxData } from '../../../../src/campaigns/ham-sdr/sandbox';
import type { HamStationConfig } from '../../../../src/ham/ham-station-config';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { standHandhelds } from '../../../../src/ham/ui/bench3d/bench-host';
import { bodyOf } from '../../../../src/ham/ui/bench3d/bench-layout-3d';
import { modelFor } from '../../../../src/ham/ui/bench3d/bench-models';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import type { Vec3 } from '../../../../src/site3d/layout/site-layout';
import { harness } from '../../manager/harness';

const stations = [...hamSdrCampaignData.scenarios, hamSdrSandboxData].flatMap((s): [string, HamStationConfig][] => {
  const config = s.settings?.hamStation as HamStationConfig | undefined;

  return config?.bench3d ? [[s.id, config]] : [];
});
const PLUG = 0.04;

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

async function open(station: HamStationConfig) {
  HamStationManager.destroy();
  const { m } = harness(structuredClone(station));
  const room = await openPlace(station.bench3d!);
  const models = m.devices().map((d) => modelFor({ kind: d.kind, profileId: d.profileId, antennaKind: d.antenna?.kind, ports: m.ports(d.id) } as never, room.catalog).model);
  const ctx = { manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] };
  const view = new BenchView3d(ctx, { ...room, layout: room.equip(room.layout, models) });
  standHandhelds(view['model_'], m);
  view.render();

  return { m, view, eye: [...room.spots, ...room.layout.spots].find((s) => s.id === room.spot)!.eye };
}

/** The things that stand on the line between two points, both in meters */
function between(view: BenchView3d, a: Vec3, b: Vec3): string[] {
  const things = [...view['space_']['bodies_'], ...view.sceneState().parts.map(bodyOf)];
  const steps = Array.from({ length: 400 }, (_, i) => a.map((n, k) => (n + ((b[k] - n) * i) / 399) * 1000));

  return things.filter(({ low, high }) => steps.some((p) => p.every((n, k) => n > low[k] && n < high[k]))).map(({ key }) => key);
}

describe('a cable end that is pulled out', () => {
  it('is looked at in most missions', () => expect(stations.length).toBeGreaterThan(15));

  it.each(stations)('%s: comes to rest in plain view, clear of all equipment', async (_id, station) => {
    const mated = ({ view }: Awaited<ReturnType<typeof open>>) =>
      view
        .sceneState()
        .cables.filter((c) => !c.isFixed)
        .flatMap((c) => c.plugs.flatMap((p, i) => (p.pick.startsWith('conn:') ? [{ cable: c.id, end: i, link: p.pick.slice('conn:'.length) }] : [])));
    const ends = mated(await open(station));
    const wrong: string[] = [];
    for (const { cable, end, link } of ends) {
      const { view, eye } = await open(station);
      view['model_'].disconnect(link);
      const plug = view.sceneState().cables.find((c) => c.id === cable)!.plugs[end];
      if (plug.pick.startsWith('conn:')) continue; // held by the mission
      const back = plug.at.map((n, i) => n + plug.out[i] * PLUG) as unknown as Vec3;
      const hit = [between(view, plug.at, back), between(view, eye, plug.at), between(view, eye, back)].flat();
      if (hit.length) wrong.push(`${link} ${cable}:${end} at ${plug.at.map((n) => n.toFixed(2))} behind or in ${[...new Set(hit)]}`);
    }
    expect(wrong).toEqual([]);
  });

  it('ham-tech-s05: lies beside the analyzer, not behind it', async () => {
    const { m, view, eye } = await open(stations.find(([id]) => id === 'ham-tech-s05')![1]);
    view['model_'].disconnect('adp-coax');
    expect(m.act({ type: 'connect', a: { deviceId: 'dipole-coax', portId: 'a' }, b: { deviceId: 'analyzer', portId: 'rf' } })).toMatchObject({ ok: true });
    const plugOf = () => view.sceneState().cables.flatMap((c) => c.plugs.map((p) => ({ ...p })));
    view.render();
    expect(plugOf().some((p) => p.pick.startsWith('conn:analyzer'))).toBe(true);
    view['model_'].disconnect(m.connections().find((c) => [c.a, c.b].some((e) => e.deviceId === 'analyzer'))!.id);
    const plug = plugOf().find((p) => p.pick === 'port:dipole-coax:a')!;
    const back = plug.at.map((n, i) => n + plug.out[i] * PLUG) as unknown as Vec3;
    expect([between(view, plug.at, back), between(view, eye, plug.at), between(view, eye, back)].flat()).toEqual([]);
    const { at } = view.sceneState().parts.find((p) => p.id === 'analyzer')!;
    expect(Math.hypot(plug.at[0] - at[0], plug.at[2] - at[2])).toBeLessThan(0.3);
    // It stays there
    view.render();
    expect(plugOf().find((p) => p.pick === plug.pick)!.at).toEqual(plug.at);
  });
});
