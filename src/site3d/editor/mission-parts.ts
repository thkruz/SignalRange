/**
 * @file mission-parts - Which parts of a station its missions need
 * @description Read from the steps of the missions and the places of the station, so that a new mission is in the list
 * without anyone adding it.
 */

import type { CampaignData } from '@app/campaigns/campaign-types';
import { SEAT } from '@app/cctv/indoor/spots';
import type { ScenarioData } from '@app/ScenarioData';
import type { PartKey, SiteLayout } from '../layout/site-layout';
import { homeStation, type StationSite } from '../sites';
import { ROOM_CONTROLS } from '../station/room-controls';

export interface StationMission {
  readonly campaign: string;
  readonly id: string;
  /** "3 Title" */
  readonly name: string;
  readonly objectives: ScenarioData['objectives'];
}

/** The missions that are played in the rooms of this station. A sandbox, which has the number 0, is not one. */
export function missionsOf(station: string, campaigns: readonly CampaignData[]): StationMission[] {
  return campaigns.flatMap((campaign) =>
    campaign.scenarios
      .filter((s) => s.number !== 0 && homeStation(s.settings?.groundStations ?? [])?.id === station)
      .map((s) => ({ campaign: campaign.id, id: s.id, name: `${s.number} ${s.title}`, objectives: s.objectives }))
  );
}

/** The missions of a campaign whose scene is not a station */
export const missionsOfCampaign = (id: string, campaigns: readonly CampaignData[]): StationMission[] =>
  campaigns
    .filter((c) => c.id === id)
    .flatMap((c) => c.scenarios.filter((s) => s.number !== 0).map((s) => ({ campaign: id, id: s.id, name: `${s.number} ${s.title}`, objectives: s.objectives })));

/** The conditions of a step wherever they stand in it */
function* conditionsIn(value: unknown): Generator<{ readonly type: string; readonly params?: { readonly part?: PartKey } }> {
  if (typeof value !== 'object' || value === null) return;
  if ('type' in value && typeof value.type === 'string') yield value as { type: string };
  for (const inner of Object.values(value)) yield* conditionsIn(inner);
}

/** Each part that a mission needs, with the missions. A place that the station lacks is named by its own word, so that it is missed. */
export function missionParts(missions: readonly StationMission[], { rooms }: Pick<StationSite, 'rooms'>): Map<PartKey, StationMission[]> {
  const at = (spot: string): PartKey => rooms.spots.find((s) => s.id === spot)?.part ?? spot;
  const hpaControl = ROOM_CONTROLS.find((c) => c.id === 'hpa-local')?.spot ?? '';
  const needs = new Map<PartKey, StationMission[]>();
  for (const mission of missions) {
    // Every mission is played at the computer
    const parts = new Set([at(SEAT)]);
    for (const { type, params } of conditionsIn(mission.objectives)) {
      if (type === 'unit-read' && params?.part !== undefined) parts.add(params.part);
      if (type === 'hpa-control-set') parts.add(at(hpaControl));
    }
    for (const part of parts) needs.set(part, [...(needs.get(part) ?? []), mission]);
  }

  return needs;
}

const modelsOf = (layout: SiteLayout): Map<PartKey, string> => new Map([...layout.racks.flatMap((r) => r.units), ...layout.items].map((p) => [p.part, p.model]));

/** The parts of this list that an edit takes away or makes into another model */
export function lostParts(before: SiteLayout, after: SiteLayout, parts: Iterable<PartKey>): PartKey[] {
  const [then, now] = [modelsOf(before), modelsOf(after)];

  return [...parts].filter((part) => then.has(part) && now.get(part) !== then.get(part));
}

export const namesOf = (missions: readonly StationMission[], all: number): string =>
  missions.length === all ? `all ${all} missions of this station` : `${missions.length === 1 ? 'mission' : 'missions'} ${missions.map((m) => m.name).join(', ')}`;
