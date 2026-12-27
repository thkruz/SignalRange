// Daily alert on the number of feedback reports. It sends counts only: no player text and no account id.
import { isServiceRole, secretMatches } from '../feedback-prune/prune.ts';

/** `total`: all reports of the last 24 hours. `topAccount`: the most reports that one account sent in that time. */
export interface DayCounts {
  total: number;
  topAccount: number;
}

/** One account can send 20 a day (feedback-submit RATE_LIMITS), so 15 says that somebody is at it. */
export const DEFAULT_LIMITS: DayCounts = { total: 50, topAccount: 15 };

export interface AlertDeps {
  counts(): Promise<DayCounts>;
  notify(text: string): Promise<void>;
  limits: DayCounts;
}

export function alertText(counts: DayCounts, limits: DayCounts): string | null {
  if (counts.total < limits.total && counts.topAccount < limits.topAccount) return null;
  return `SignalRange feedback: ${counts.total} reports in the last 24 hours (alert at ${limits.total}). Most from one account: ${counts.topAccount} (alert at ${limits.topAccount}).`;
}

/** A limit from the environment, or the default when it is missing or not a positive whole number */
export const limitFrom = (raw: string | undefined, fallback: number): number => (raw !== undefined && /^[1-9]\d{0,6}$/u.test(raw) ? Number(raw) : fallback);

const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function handleAlert(req: Request, deps: AlertDeps, secret: string): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (!isServiceRole(req.headers.get('authorization')) || !secretMatches(req.headers.get('x-alert-secret'), secret)) return json(401, { ok: false, error: 'unauthorized' });
  try {
    const counts = await deps.counts();
    const text = alertText(counts, deps.limits);
    if (text !== null) await deps.notify(text);
    return json(200, { ok: true, alerted: text !== null, ...counts });
  } catch {
    // A failed count or a failed message must show as a failed run in the scheduler.
    return json(500, { ok: false, error: 'internal-error' });
  }
}
