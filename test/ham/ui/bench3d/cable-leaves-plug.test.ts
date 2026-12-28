import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { hamSdrCampaignData } from '../../../../src/campaigns/ham-sdr/campaign-data';
import { hamSdrSandboxData } from '../../../../src/campaigns/ham-sdr/sandbox';
import type { HamStationConfig } from '../../../../src/ham/ham-station-config';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { standHandhelds } from '../../../../src/ham/ui/bench3d/bench-host';
import { readBench } from '../../../../src/ham/ui/bench3d/bench-input';
import type { PlacedCable, PlacedPlug } from '../../../../src/ham/ui/bench3d/bench-layout-3d';
import { modelFor } from '../../../../src/ham/ui/bench3d/bench-models';
import { drawCable } from '../../../../src/ham/ui/bench3d/bench-parts-3d';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { KIT } from '../../../../src/ham/ui/bench3d/mates';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { plugModel } from '../../../../src/ham/ui/bench3d/sdr-parts';
import type { Vec3 } from '../../../../src/site3d/layout/site-layout';
import { harness } from '../../manager/harness';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

const START_MM = 1;
const ASKEW_DEG = 10;
/** How far past the plug its first direction is read, mm */
const FIRST_MM = 5;

const missions = [...hamSdrCampaignData.scenarios, hamSdrSandboxData].flatMap((s): [string, HamStationConfig][] => {
  const config = s.settings?.hamStation as HamStationConfig | undefined;

  return config ? [[s.id, config]] : [];
});

/** How far the model of a plug goes back from its mating face, from the corners in its file, mm */
function rearOfModel(id: string): number {
  const file = ['public/cctv/ham/bench', 'public/cctv/ham/sdr', 'public/cctv/ham', 'public/cctv'].map((dir) => `${dir}/${id}.glb`).find((path) => existsSync(path));
  if (!file) throw new Error(`no file for ${id}`);
  const data = readFileSync(file);
  const { nodes, meshes, accessors } = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)).toString()) as {
    nodes: { mesh?: number; translation?: number[]; scale?: number[] }[];
    meshes: { primitives: { attributes: { POSITION: number } }[] }[];
    accessors: { min: number[]; componentType: number }[];
  };
  const lows = nodes.flatMap((n) =>
    n.mesh === undefined
      ? []
      : meshes[n.mesh].primitives.map(({ attributes }) => {
          const { min, componentType } = accessors[attributes.POSITION];

          return (min[2] / (componentType === 5122 ? 32767 : 1)) * (n.scale?.[2] ?? 1) + (n.translation?.[2] ?? 0);
        })
  );

  return (KIT[id].mates[0].at[2] - Math.min(...lows)) * 1000;
}

/** The same for a plug that is drawn in code, from what is drawn */
function rearOfDrawing(cable: PlacedCable, i: number): number {
  const { at, out } = cable.plugs[i];
  let rear = 0;
  for (const shape of drawCable(cable).plugs[i].values()) {
    const p = shape.geometry().getAttribute('position');
    for (let k = 0; k < p.count; k++) {
      rear = Math.max(
        rear,
        [p.getX(k), p.getY(k), p.getZ(k)].reduce((sum, v, axis) => sum + (v - at[axis]) * out[axis], 0)
      );
    }
  }

  return rear * 1000;
}

const rearOf = (cable: PlacedCable, i: number): number => {
  const { model, family, gender } = cable.plugs[i];
  const id = model ?? plugModel(family, gender);

  return id ? rearOfModel(id) : rearOfDrawing(cable, i);
};

/** How far the line passes from the rear end of the plug, and the angle at which it goes on from there */
function leaving(points: readonly Vec3[], { at, out }: PlacedPlug, rearMm: number): { offMm: number; askewDeg: number } {
  const rear = at.map((v, k) => v + (out[k] * rearMm) / 1000);
  const away = (p: readonly number[], q: readonly number[]): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 1000;
  const isFirst = away(points[0], at) < away(points[points.length - 1], at);
  const fine = (isFirst ? points : [...points].reverse()).flatMap((p, i, all) => {
    if (i === all.length - 1) return [p];
    const steps = Math.ceil(away(p, all[i + 1]) / 0.25) || 1;

    return Array.from({ length: steps }, (_, k): Vec3 => p.map((v, x) => v + ((all[i + 1][x] - v) * k) / steps) as unknown as Vec3);
  });
  // Only the piece at this plug: a cable may pass near it again
  let near = 0;
  for (let i = 1, gone = 0; i < fine.length && gone < rearMm * 1.5; i++) {
    gone += away(fine[i], fine[i - 1]);
    if (away(fine[i], rear) < away(fine[near], rear)) near = i;
  }
  const from = fine[near];
  const next = fine.slice(near).find((p) => away(p, from) >= FIRST_MM) ?? fine[fine.length - 1];
  const long = away(next, from) / 1000 || 1;
  const cos = next.reduce((sum, v, k) => sum + ((v - from[k]) / long) * out[k], 0);

  return { offMm: away(from, rear), askewDeg: (Math.acos(Math.min(1, cos)) * 180) / Math.PI };
}

describe('a cable on the 3D bench leaves the rear end of its plug, along the plug', () => {
  it('is looked at in every mission with a station', () => expect(missions.length).toBeGreaterThan(8));

  it.each(missions)('%s', async (_id, station) => {
    const { m } = harness(structuredClone(station));
    const room = await openPlace(station.bench3d ?? 'shack');
    const models = m.devices().map((d) => modelFor({ kind: d.kind, profileId: d.profileId, antennaKind: d.antenna?.kind, ports: m.ports(d.id) } as never, room.catalog).model);
    const ctx = { manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] };
    const view = new BenchView3d(ctx, { ...room, layout: room.equip(room.layout, models) });
    standHandhelds(view['model_'], m);
    view.render();
    const input = readBench(view['model_'], m);
    const space = view['space_'];
    const forms = { quick: space.quick(input, []).state, full: space.layOut(input) };
    const found = Object.entries(forms).flatMap(([form, { cables }]) =>
      cables.flatMap((c) =>
        c.plugs.map((plug, i) => {
          const rear = rearOf(c, i);

          return { form, plug: `${c.id} ${plug.pick} ${plug.family}`, rear, ...leaving(c.runs[0].points, plug, rear) };
        })
      )
    );
    if (process.env.SHOW) console.log(found.map((f) => `${_id} ${f.form} ${f.plug} rear ${f.rear.toFixed(1)} off ${f.offMm.toFixed(1)} askew ${f.askewDeg.toFixed(0)}`).join('\n'));
    expect(found.length).toBe(forms.full.cables.length * 4);
    expect(found.filter((f) => f.offMm > START_MM || f.askewDeg > ASKEW_DEG).map((f) => `${f.form} ${f.plug}: ${f.offMm.toFixed(1)} mm, ${f.askewDeg.toFixed(0)} degrees`)).toEqual(
      []
    );
  });
});
