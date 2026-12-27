/** @file bench-views - What the level editor can show on the radio bench or in the yard: the bare scene, or the equipment of one mission */
import { createAntenna } from '@app/ham/rf/antenna-model';
import { portsFor } from '@app/ham/station/station-devices';
import { missionModels } from '@app/ham/ui/bench3d/mission-models';
import { type BenchPlaceId, openPlace } from '@app/ham/ui/bench3d/places';
import type { SceneView } from '@app/site3d/editor/scenes/scene-site';
import type { PartKey, SiteLayout } from '@app/site3d/layout/site-layout';
import { type Companions, piecesFor, SEAT } from './mission-equipment';

export async function benchViews(id: BenchPlaceId, file: SiteLayout, companions: Companions = {}): Promise<SceneView[]> {
  const [{ hamTechScenarios }, place] = await Promise.all([import('../tech'), openPlace(id)]);
  const spare = place.layout.items.filter((i) => place.spare.includes(i.part));
  /** With what stands on them, as the antenna on its tripod */
  const withTop = (parts: readonly PartKey[]): PartKey[] => {
    const all = new Set(parts);
    for (let before = -1; before !== all.size; ) {
      before = all.size;
      for (const { part, on } of place.layout.items) if (on !== undefined && all.has(on)) all.add(part);
    }

    return [...all];
  };
  const missions = hamTechScenarios.flatMap(({ id: mission, number, title, settings }): SceneView[] => {
    const station = settings?.hamStation;
    if (station?.bench3d !== id) return [];
    const devices = station.devices.map((d) => ({ ...d, antenna: d.antenna && createAntenna(d.antenna.kind, d.antenna.overrides ?? {}) }));
    const ports = new Map(station.devices.map((d) => [d.id, portsFor(d)]));
    const models = missionModels(devices, station, (part) => ports.get(part) ?? [], place.catalog);
    const known = new Set(place.layout.items.map((i) => i.model));
    const pieces = piecesFor(
      file,
      models.filter((m) => m && !known.has(m)),
      companions
    );

    return [{ id: mission, name: `${number} ${title}`, parts: [...withTop(spare.filter((i) => models.includes(i.model)).map((i) => i.part)), ...pieces] }];
  });
  const seats = file.items.flatMap(({ part }) => (part.startsWith(SEAT) ? [part] : []));

  return [
    { id: '', name: 'Bare scene', parts: withTop(spare.map((i) => i.part)) },
    ...missions,
    ...(seats.length > 0 ? [{ id: 'seats', name: 'Places of the carried antenna', parts: [...withTop(['antenna-tripod']), ...seats] }] : []),
  ];
}
