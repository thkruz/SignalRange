import { writeFileSync } from 'node:fs';
import { hamTechScenarios } from '@app/campaigns/ham-sdr/tech';
import type { HamStationConfig } from '@app/ham/ham-station-config';
import { HamStationManager } from '@app/ham/ham-station-manager';
import { standHandhelds } from '@app/ham/ui/bench3d/bench-host';
import { modelFor } from '@app/ham/ui/bench3d/bench-models';
import { BenchView3d } from '@app/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '@app/ham/ui/bench3d/places';
import { afterEach, expect, it } from 'vitest';
import { harness } from '../../ham/manager/harness';
import before from './mission-benches-before.json';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

const ANTENNA_PLACES = ['bench', 'sill', 'mast'] as const;
const FILE = 'test/campaigns/ham-sdr/mission-benches-before.json';
const tidy = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v)));

/** Everything that the 3D bench of a mission places, for each place that its antenna can be carried to */
async function benchOf(station: HamStationConfig): Promise<unknown> {
  const isCarried = station.devices.some((d) => d.antenna?.overrides?.place);
  const states = [];
  for (const place of isCarried ? ANTENNA_PLACES : [undefined]) {
    const config = structuredClone(station);
    if (place) for (const d of config.devices) if (d.antenna?.overrides?.place) d.antenna.overrides.place = place;
    const { m } = harness(config);
    const room = await openPlace(config.bench3d ?? 'shack');
    const models = m.devices().map((d) => {
      const [antennaKind, elementsM] = [d.antenna?.kind, d.antenna?.elementLengthsM];

      return modelFor({ kind: d.kind, profileId: d.profileId, antennaKind, elementsM, isOutside: m.config.outside3d?.includes(d.id), ports: m.ports(d.id) }, room.catalog).model;
    });
    const layout = room.equip(room.layout, models);
    const view = new BenchView3d({ manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] }, { ...room, layout });
    standHandhelds(view['model_'], m);
    view.render();
    const { parts, cables, scenery } = view.sceneState();
    states.push({
      antenna: place,
      room: layout.items.map((i) => [i.part, i.model, ...i.at, ...i.rot, i.on ?? ''].join(' ')),
      seen: scenery.map((i) => i.part).join(' '),
      parts: parts.map((p) => [p.id, p.model.model, ...[...p.at, p.yaw, ...(p.seat ?? [])].map((n) => Math.round(n * 1e6) / 1e6 + 0)].join(' ')),
      cables: cables.map((c) => [c.id, ...c.runs.flatMap((r) => r.points.flat()).map((n) => Math.round(n * 1e4) / 1e4 + 0)].join(' ')),
      marks: view['space_']['marks_']().map((k) => tidy(k.at)),
    });
    view.dispose();
  }

  return tidy(states);
}

const missions = hamTechScenarios.flatMap((s) => (s.settings?.hamStation ? [{ id: s.id, station: s.settings.hamStation }] : []));

it('has every mission of the campaign in the frozen copy', async () => {
  if (process.env.FREEZE_BENCHES) {
    const all: Record<string, unknown> = {};
    for (const { id, station } of missions) all[id] = await benchOf(station);
    writeFileSync(FILE, `${JSON.stringify(all, null, 1)}\n`);
  }
  expect(missions).toHaveLength(17);
  expect(Object.keys(before).sort()).toEqual(missions.map((m) => m.id).sort());
});

/** The copy has one sum of two decimals as 3.9499999999999997 */
const withoutNoise = (kept: unknown): unknown => JSON.parse(JSON.stringify(kept).replace(/-?\d+\.\d{12,}/gu, (n) => String(Number(Number(n).toFixed(9)))));

it.each(missions)('keeps the bench of $id as it was before the equipment had its places in the layout files', async ({ id, station }) => {
  expect(await benchOf(station)).toEqual(withoutNoise(before[id as keyof typeof before]));
});
