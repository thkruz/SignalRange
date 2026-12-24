import { type StationSite, stationSite } from '../sites';
import type { StationFiles } from '../station-file-types';

/** Where a local server makes a station and answers its files: see scripts/site3d-station-new.mjs */
export const STATION_PATH = '/__site3d/station/';

/** A station as its files are now, which the page may have been built without. Nothing where no server offers it. */
export async function stationFromRepo(id: string): Promise<StationSite | undefined> {
  try {
    const response = await fetch(`${STATION_PATH}${id}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) return undefined;
    const { site, layout, cables, light } = (await response.json()) as Pick<StationFiles, 'site' | 'layout'> & {
      cables: Awaited<ReturnType<StationFiles['cables']>>;
      light: Awaited<ReturnType<StationFiles['light']>>;
    };

    return stationSite({ site, layout, cables: () => Promise.resolve(cables), light: () => Promise.resolve(light) });
  } catch {
    return undefined;
  }
}

/** Copies the files of a station. Answers the new one's name in the address, or why there is none. */
export async function newStation(from: string, id: string, name: string): Promise<{ site: string } | { error: string }> {
  try {
    const response = await fetch(`${STATION_PATH}${from}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name }),
      signal: AbortSignal.timeout(60_000),
    });
    const answer = (await response.json().catch(() => undefined)) as { site?: string; error?: string } | undefined;
    if (response.ok && answer?.site) return { site: answer.site };

    return { error: answer?.error ?? `this server cannot make a station (${response.status})` };
  } catch {
    return { error: 'the server did not answer' };
  }
}
