import type { LightRecord } from './light';

/** Where a local server bakes the light: see scripts/site3d-bake-server.mjs */
export const BAKE_PATH = '/__site3d/bake/';

export interface BakeState {
  readonly state: 'idle' | 'running' | 'done' | 'failed';
  /** The last words of the bake */
  readonly message: string;
  /** When it began, ms */
  readonly since?: number;
  /** The placement that the light in the files was baked for */
  readonly light: LightRecord;
}

/** How the bake goes; nothing where no server offers it */
export async function bakeState(site: string): Promise<BakeState | undefined> {
  try {
    const response = await fetch(`${BAKE_PATH}${site}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });

    return response.ok && response.headers.get('content-type')?.startsWith('application/json') ? ((await response.json()) as BakeState) : undefined;
  } catch {
    return undefined;
  }
}

/** Starts the bake of the layout file as it is. Answers why not, or nothing when it runs. */
export async function startBake(site: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${BAKE_PATH}${site}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (response.ok) return undefined;
    const answer = (await response.json().catch(() => undefined)) as { error?: string } | undefined;

    return answer?.error ?? `this server cannot bake (${response.status})`;
  } catch {
    return 'the server did not answer';
  }
}

/** What the light section says and offers, from what is out of date and how the last bake went */
export function bakeWords(bake: BakeState | undefined, staleCount: number, now: number): { state: 'needed' | 'running' | 'done' | 'failed'; text: string } {
  if (bake?.state === 'running')
    return { state: 'running', text: `The light is being baked, for ${Math.max(0, Math.round((now - (bake.since ?? now)) / 60_000))} min now. You can go on working.` };
  if (bake?.state === 'failed' && staleCount > 0) return { state: 'failed', text: `The bake failed, and the old light was kept: ${bake.message}` };
  if (staleCount > 0) return { state: 'needed', text: 'Out of date: these changed since the light was baked.' };

  return { state: 'done', text: 'The baked light is up to date.' };
}
