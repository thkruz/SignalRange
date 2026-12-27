/**
 * @file draft-rooms - A test run plays in the rooms of an unsaved layout
 * @description The game places everything by the layout of the station, so a test run only has to put its draft in the
 * place of that layout.
 */

import { useTestVariant } from '../faults/play-variant';
import type { SiteLayout } from '../layout/site-layout';
import { roomsOf, SITES, type StationSite } from '../sites';
import type { TestRun } from './isolate';

/** Makes the draft the layout of its station. Only for the page of a test run, which ends with it. */
export function useDraft({ site: name, layoutText, assets, variant, report }: TestRun): void {
  const site: { -readonly [K in keyof StationSite]: StationSite[K] } = SITES[name];
  const draft = JSON.parse(layoutText) as SiteLayout;
  site.layout = () => Promise.resolve(draft);
  site.rooms = roomsOf(draft) ?? site.rooms;
  site.assets = assets ?? site.assets;
  useTestVariant(variant, report);
}
