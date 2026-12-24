import type { SiteLayout } from '../layout/site-layout';
import { cableClient, type Laid } from './cable-client';
import type { CableChoices } from './route-cables';

interface Ahead {
  readonly layout: SiteLayout;
  readonly isRounded: boolean;
  readonly laid: Laid;
}

/** The station that was laid last. A mission that starts again in the same rooms has its cables at once. */
let last: Ahead | undefined;

/** Lays the cables of a station while the loading screen is up. It never fails: without a result they are laid when the room is made. */
export async function layAhead(layout: SiteLayout, choices: CableChoices, isRounded: boolean): Promise<void> {
  if (last?.layout === layout && last.isRounded === isRounded) {
    return;
  }
  const room = cableClient.room();
  try {
    const laid = await room.request('settle', { kind: 'station', layout, choices }, isRounded);
    last = laid && { layout, isRounded, laid };
  } catch (error) {
    console.warn('The cables could not be laid ahead:', error);
  } finally {
    room.end();
  }
}

/** The cables of this very layout, when they are ready */
export const laidAhead = (layout: SiteLayout, isRounded: boolean): Laid | undefined => (last?.layout === layout && last.isRounded === isRounded ? last.laid : undefined);
