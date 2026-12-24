import { type LightRecord, lightRecord, SHELL } from '../src/site3d/editor/light';
import type { PartKey, PartsCatalog, SiteLayout } from '../src/site3d/layout/site-layout';

/** The models of the rooms, as the art folder and the game name them */
export type ShellName = 'room' | 'ops-room';

/** The rooms whose light the changed parts are in, before or after the change */
export function roomsToBake(stale: readonly PartKey[], baked: LightRecord, layout: SiteLayout, catalog: PartsCatalog): ShellName[] {
  const now = lightRecord(layout, catalog);
  const found = new Set<ShellName>();
  const wall = layout.shape?.door.x ?? 0;
  for (const part of stale) {
    if (part.startsWith(SHELL)) {
      found.add(part === `${SHELL}equipment` ? 'room' : 'ops-room');
      continue;
    }
    for (const text of [baked[part], now[part]]) {
      // "model x,y,z ...", see light.ts
      const x = Number.parseFloat(text?.split(' ')[1] ?? '');
      if (!Number.isNaN(x)) found.add(x < wall ? 'ops-room' : 'room');
    }
  }

  return (['ops-room', 'room'] as const).filter((r) => found.has(r));
}
