import { afterEach, describe, expect, it } from 'vitest';
import { hamSdrCampaignData } from '../../../../src/campaigns/ham-sdr/campaign-data';
import { hamSdrSandboxData } from '../../../../src/campaigns/ham-sdr/sandbox';
import type { HamStationConfig } from '../../../../src/ham/ham-station-config';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { standHandhelds } from '../../../../src/ham/ui/bench3d/bench-host';
import { modelFor } from '../../../../src/ham/ui/bench3d/bench-models';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { distance, lookPose } from '../../../../src/site3d/interaction/camera';
import type { Vec3 } from '../../../../src/site3d/layout/site-layout';
import { harness } from '../../manager/harness';

const stations = [...hamSdrCampaignData.scenarios, hamSdrSandboxData].flatMap((s): [string, HamStationConfig][] => {
  const config = s.settings?.hamStation as HamStationConfig | undefined;

  return config?.bench3d ? [[s.id, config]] : [];
});

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

async function open(station: HamStationConfig) {
  const { m } = harness(structuredClone(station));
  const room = await openPlace(station.bench3d!);
  const models = m
    .devices()
    .map(
      (d) =>
        modelFor({ kind: d.kind, profileId: d.profileId, antennaKind: d.antenna?.kind, isOutside: m.config.outside3d?.includes(d.id), ports: m.ports(d.id) } as never, room.catalog)
          .model
    );
  const ctx = { manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] };
  const view = new BenchView3d(ctx, { ...room, layout: room.equip(room.layout, models) });
  standHandhelds(view['model_'], m);
  view.render();

  return { m, view };
}

/** Inside faces of the shack: x to both sides, z to both sides, and the ceiling */
const SHACK = { x: 1.6, z: 1.3, y: 2.3 };

describe('a close view', () => {
  it('is looked at in most missions', () => expect(stations.length).toBeGreaterThan(15));

  it.each(stations)('%s: the eye is inside the shack, or above the grass of the yard', async (_id, station) => {
    const { view } = await open(station);
    const state = view.sceneState();
    const jacks = [...state.jacks, ...state.cables.flatMap((c) => c.plugs)];
    const middleOf = (id: string): Vec3 | undefined => {
      const [a, b] = state.cables.find((c) => `dev:${c.id}` === id)?.plugs ?? [];

      return a && b && (a.at.map((n, i) => (n + b.at[i]) / 2) as unknown as Vec3);
    };
    const wrong: string[] = [];
    let seen = 0;
    for (const { id, closeup } of view['parts_']()) {
      if (!closeup) continue;
      const at = (closeup.at ?? state.parts.find((s) => `dev:${s.id}` === id)?.at ?? jacks.find((j) => j.pick === id)?.at ?? middleOf(id)) as Vec3 | undefined;
      if (!at) {
        wrong.push(`${id} is nowhere`);
        continue;
      }
      // What stands in the yard is looked at in the yard
      const isIndoors = station.bench3d === 'shack' && Math.abs(at[0]) < SHACK.x && Math.abs(at[2]) < SHACK.z;
      for (const aspect of [1.6, 16 / 9, 4 / 3]) {
        const { from, fov } = lookPose(at, closeup.dir, closeup.size, aspect, closeup.room);
        const isFine = from[1] > 0 && (!isIndoors || (Math.abs(from[0]) < SHACK.x && Math.abs(from[2]) < SHACK.z && from[1] < SHACK.y));
        if (!isFine || distance(from, at) < 0.1 || fov > 80) wrong.push(`${id} from ${from.map((n) => n.toFixed(2))}, ${fov.toFixed(0)} degrees`);
      }
      seen++;
    }
    view.dispose();
    expect(seen).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it('shows all of the antenna on the wall, from the middle of the room', async () => {
    const { view } = await open(stations.find(([id]) => id === 'ham-tech-s08')![1]);
    const { closeup } = view['parts_']().find((p) => p.id === 'dev:df-yagi')!;
    const at = view.sceneState().parts.find((p) => p.id === 'df-yagi')!.at;
    const { from, fov } = lookPose(at, closeup!.dir, closeup!.size, 1.6, closeup!.room);
    expect(from[0]).toBeGreaterThan(at[0] + 1);
    const inPicture = 2 * distance(from, at) * Math.tan((fov * Math.PI) / 360);
    expect(inPicture).toBeGreaterThan(1.2);
    view.dispose();
  });
});
