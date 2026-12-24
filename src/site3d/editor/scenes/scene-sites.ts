/** @file scene-sites - The scenes that the level editor opens beside the stations, by the name in its address */
import type { PartKey, SiteLayout } from '../../layout/site-layout';
import type { StationMission } from '../mission-parts';
import type { SceneSite } from './scene-site';

const SCENES: Readonly<Record<string, () => Promise<SceneSite>>> = {
  'ham-shack': async () => (await import('@app/campaigns/ham-sdr/site3d/ham-editor')).shackSite,
  'ham-yard': async () => (await import('@app/campaigns/ham-sdr/site3d/ham-editor')).yardSite,
  'c6-camp': async () => (await import('@app/campaigns/frontline/site3d/camp-editor')).campSite,
};
export const SCENE_NAMES: readonly string[] = Object.keys(SCENES);

export const sceneSite = async (name: string): Promise<SceneSite | undefined> => (Object.hasOwn(SCENES, name) ? await SCENES[name]() : undefined);

export const neededParts = ({ needed }: SceneSite, missions: readonly StationMission[]): Map<PartKey, readonly StationMission[]> => new Map(needed.map((part) => [part, missions]));

/** Why this edit cannot be made here, if it cannot */
export function notHere({ fixed, straight, models }: SceneSite, before: SiteLayout, after: SiteLayout): string | undefined {
  const of = (layout: SiteLayout, part: PartKey) => layout.items.find((i) => i.part === part);
  const held = [...fixed].find((part) => JSON.stringify(of(before, part)) !== JSON.stringify(of(after, part)));
  if (held !== undefined) return `${held} is part of the room itself, so it stays as it is.`;
  const names = (layout: SiteLayout): string => layout.items.map((i) => i.part).join();
  if (models.size === 0 && names(before) !== names(after)) return 'The things here are pieces of one model: they can be moved and turned, but not added or taken away.';
  const turned = [...(straight ?? [])].find((part) => of(after, part)?.rot.some((n, i) => n !== of(before, part)?.rot[i]));

  return turned === undefined ? undefined : `${turned} can be moved, but it cannot be turned.`;
}
