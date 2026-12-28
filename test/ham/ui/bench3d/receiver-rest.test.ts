import { afterEach, describe, expect, it } from 'vitest';
import { hamSdrCampaignData } from '../../../../src/campaigns/ham-sdr/campaign-data';
import { hamSdrSandboxData } from '../../../../src/campaigns/ham-sdr/sandbox';
import type { HamStationConfig } from '../../../../src/ham/ham-station-config';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { standHandhelds } from '../../../../src/ham/ui/bench3d/bench-host';
import { modelFor } from '../../../../src/ham/ui/bench3d/bench-models';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { harness } from '../../manager/harness';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

const GAP_MM = 10;
const missions = [...hamSdrCampaignData.scenarios, hamSdrSandboxData].flatMap((s): [string, HamStationConfig][] => {
  const config = s.settings?.hamStation as HamStationConfig | undefined;

  return config?.bench3d && config.devices.some((d) => d.kind === 'sdr') ? [[s.id, config]] : [];
});

async function open(station: HamStationConfig) {
  const { m } = harness(structuredClone(station));
  const room = await openPlace(station.bench3d!);
  const models = m.devices().map((d) => modelFor({ kind: d.kind, profileId: d.profileId, antennaKind: d.antenna?.kind, ports: m.ports(d.id) } as never, room.catalog).model);
  const ctx = { manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] };
  const view = new BenchView3d(ctx, { ...room, layout: room.equip(room.layout, models) });
  const model = view['model_'];
  standHandhelds(model, m);
  view.render();
  const usbOf = () =>
    m.connections().filter(
      (c) =>
        [c.a, c.b].some((e) =>
          m
            .ports(e.deviceId)
            .find((p) => p.id === e.portId)
            ?.family?.startsWith('USB')
        ) && [c.a, c.b].some((e) => m.device(e.deviceId)?.kind === 'sdr')
    );

  return { m, view, model, usbOf };
}
type Bench = Awaited<ReturnType<typeof open>>;

/** What a receiver, with all that hangs on it, is nearer to than the gap */
function touching({ view, model }: Bench, id: string): string[] {
  const seats = model.seats();
  const rides = (x: string): boolean => x === id || (seats.has(x) && rides(seats.get(x)!.parentId));
  const parts = view.sceneState().parts.filter((p) => Math.abs(p.at[1] - view['space_'].height) < 0.05);
  const others = [...parts.filter((p) => !rides(p.id)).map((p) => view['space_'].outlineOf(p)), ...view['space_']['bodies_']];
  const own = parts.filter((p) => rides(p.id)).map((p) => view['space_'].outlineOf(p));
  expect(own.length).toBeGreaterThan(0);

  return others.filter((o) => own.some((b) => [0, 2].every((i) => b.low[i] < o.high[i] + GAP_MM && b.high[i] > o.low[i] - GAP_MM))).map((o) => o.key);
}

describe('a USB receiver that is not plugged in', () => {
  it('is looked at in more than one mission', () => expect(missions.length).toBeGreaterThan(3));

  describe.each(missions)('%s', (_id, station) => {
    it('lies clear of the laptop and all else on the bench', async () => {
      const b = await open(station);
      for (const c of b.usbOf()) b.model.disconnect(c.id);
      for (const d of b.m.devices().filter((x) => x.kind === 'sdr' && !b.model.seats().has(x.id))) expect(touching(b, d.id)).toEqual([]);
    });

    it('does so too after it was dragged into the laptop and unplugged', async () => {
      const b = await open(station);
      for (const c of b.usbOf()) b.model.disconnect(c.id);
      let plugged = 0;
      for (const d of b.m.devices().filter((x) => x.kind === 'sdr')) {
        const mate = b.model.matesFor(d.id, null).find((x) => b.m.device(x.target.deviceId)?.kind === 'laptop');
        const laptop = mate && b.view['space_'].where(mate.target.deviceId);
        if (!mate || !laptop) continue;
        b.model.move(d.id, laptop);
        expect(b.model.dropPart({ id: d.id, from: null, seat: null, pulled: false, mate })?.ok).toBe(true);
        b.view.render();
        const link = b.usbOf().find((c) => [c.a, c.b].some((e) => e.deviceId === d.id))!;
        b.model.disconnect(link.id);
        expect(touching(b, d.id)).toEqual([]);
        plugged++;
      }
      if (b.m.devices().some((d) => d.kind === 'laptop')) expect(plugged).toBeGreaterThan(0);
    });
  });

  it.each(['disconnect', 'unplug', 'drag'])('lies beside a laptop that was moved to its place (%s)', async (how) => {
    const b = await open(missions[0][1]);
    const sdr = b.m.devices().find((d) => d.kind === 'sdr')!.id;
    for (const c of b.usbOf()) b.model.disconnect(c.id);
    const home = b.view['space_'].where(sdr)!;
    const mate = b.model.matesFor(sdr, null).find((x) => b.m.device(x.target.deviceId)?.kind === 'laptop')!;
    b.model.dropPart({ id: sdr, from: null, seat: null, pulled: false, mate });
    b.model.move('laptop', { x: home.x - 0.05, y: home.y + 0.05 });
    b.view.render();
    if (how === 'disconnect') b.model.disconnect(b.usbOf()[0].id);
    else if (how === 'unplug') b.model.unplugPart(sdr);
    else {
      const seat = b.model.seats().get(sdr)!;
      b.model.unseat = seat.connId;
      b.model.move(sdr, home);
      b.view.render();
      b.model.unseat = null;
      b.model.dropPart({ id: sdr, from: null, seat, pulled: true, mate: null });
    }
    b.view.render();
    expect(b.usbOf()).toEqual([]);
    expect(touching(b, sdr)).toEqual([]);
  });

  it.each([0, 0.02, 0.04, 0.06, 0.1])('lies clear after a drag that missed the port by %s m, and after it is plugged in and unplugged', async (miss) => {
    const b = await open(missions[0][1]);
    const sdr = b.m.devices().find((d) => d.kind === 'sdr')!.id;
    for (const c of b.usbOf()) b.model.disconnect(c.id);
    const mate = b.model.matesFor(sdr, null).find((x) => b.m.device(x.target.deviceId)?.kind === 'laptop')!;
    const [own, port] = [b.view['space_'].jackOf(mate.own)!, b.view['space_'].jackOf(mate.target)!];
    const start = b.view['space_'].where(sdr)!;
    b.model.move(sdr, { x: start.x + port.at[0] - own.at[0] - miss, y: start.y + port.at[2] - own.at[2] + miss });
    b.view['draw_']();
    b.model.dropPart({ id: sdr, from: null, seat: null, pulled: false, mate: null });
    b.view['draw_']();
    expect(touching(b, sdr)).toEqual([]);
    const from = b.model.pins.get(sdr) ?? null;
    b.model.move(sdr, b.view['space_'].where('laptop')!);
    b.view['draw_']();
    b.model.dropPart({ id: sdr, from, seat: null, pulled: false, mate });
    b.view['draw_']();
    b.model.disconnect(b.usbOf()[0].id);
    expect(touching(b, sdr)).toEqual([]);
  });

  it('is kept off the whole laptop as it is drawn, with its USB port', async () => {
    const { view } = await open(missions[0][1]);
    const laptop = view['space_'].outlineOf(view.sceneState().parts.find((p) => p.id === 'laptop')!);
    const port = view['space_'].jackOf({ deviceId: 'laptop', portId: 'usb1' })!;
    expect(port.at[2] * 1000).toBeGreaterThan(laptop.low[2]);
    expect(port.at[2] * 1000).toBeLessThan(laptop.high[2]);
    expect(laptop.high[2] - laptop.low[2]).toBeGreaterThan(280);
  });

  it('goes back to where the player had put it', async () => {
    const b = await open(missions[0][1]);
    const sdr = b.m.devices().find((d) => d.kind === 'sdr')!.id;
    const usb = b.usbOf()[0];
    if (usb) b.model.disconnect(usb.id);
    const mate = b.model.matesFor(sdr, null).find((x) => b.m.device(x.target.deviceId)?.kind === 'laptop')!;
    const home = b.view['space_'].where(sdr)!;
    const spot = { x: home.x - 0.02, y: home.y + 0.02 };
    b.model.move(sdr, b.view['space_'].where('laptop')!);
    b.model.dropPart({ id: sdr, from: spot, seat: null, pulled: false, mate });
    b.model.disconnect(b.usbOf()[0].id);
    const now = b.view['space_'].where(sdr)!;
    expect(Math.hypot(now.x - spot.x, now.y - spot.y)).toBeLessThan(0.001);
  });
});
