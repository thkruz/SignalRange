// Request handler for client-errors: crash reports of the game. All I/O comes in through `Deps`.
// The caller is anyone with the public key, so nothing in the body is trusted: it is rebuilt with the same rules
// as in the client, and the address of the caller is neither stored nor logged.
import { cleanBatch, type ErrorBatch } from '../_shared/error-report-rules.ts';
import { declaredLengthRefused, readBounded } from '../_shared/http-body.ts';

/** Reports, not requests. The session is a random id per visit; the global ceiling covers a sender that changes it. */
export const RATE_LIMITS = { perHour: 10, perDay: 30, globalPerHour: 300 } as const;
/** Five reports of 300 characters and 15 frames fit well inside this. */
export const MAX_BODY_BYTES = 32_768;
const BODY_READ_TIMEOUT_MS = 5_000;
const MAX_READS_PER_ISOLATE = 20;

export type SubmitResult = { allowed: true; stored: number } | { allowed: false; scope: 'hour' | 'day' | 'global'; retryAfterSec: number };

export interface Deps {
  isRegisteredScenario(id: string): boolean;
  /** Checks the limits and stores the reports in one transaction. */
  submit(batch: ErrorBatch): Promise<SubmitResult>;
  log?(event: string, detail?: Record<string, unknown>): void;
  allowedOrigin?: string;
  bodyTimeoutMs?: number;
}

let reads = 0;

function respond(status: number, body: Record<string, unknown>, deps: Deps, extra: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': deps.allowedOrigin ?? '*',
      'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      Vary: 'Origin',
      ...extra,
    },
  });
}

export async function handleClientErrors(req: Request, deps: Deps): Promise<Response> {
  const fail = (status: number, error: string, extra?: Record<string, string>) => respond(status, { ok: false, error }, deps, extra);
  if (req.method === 'OPTIONS') return respond(204, {}, deps);
  if (req.method !== 'POST') return fail(405, 'method-not-allowed', { Allow: 'POST, OPTIONS' });
  if (declaredLengthRefused(req, MAX_BODY_BYTES)) return fail(413, 'payload-too-large');
  if (!/^application\/json\b/iu.test(req.headers.get('content-type') ?? '')) return fail(415, 'unsupported-media-type');
  if (reads >= MAX_READS_PER_ISOLATE) return fail(429, 'too-many-requests', { 'Retry-After': '2' });

  try {
    let raw: string | null | 'timeout';
    reads++;
    try {
      raw = await readBounded(req, MAX_BODY_BYTES, deps.bodyTimeoutMs ?? BODY_READ_TIMEOUT_MS);
    } finally {
      reads--;
    }
    if (raw === 'timeout') return fail(408, 'request-timeout');
    if (raw === null) return fail(413, 'payload-too-large');
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return fail(400, 'invalid-json');
    }
    const batch = cleanBatch(payload, deps.isRegisteredScenario);
    if (!batch) return fail(400, 'invalid-report');
    const result = await deps.submit(batch);
    if (!result.allowed) {
      deps.log?.('rate-limited', { scope: result.scope });
      return fail(429, 'rate-limited', { 'Retry-After': String(result.retryAfterSec) });
    }
    return respond(200, { ok: true, stored: result.stored }, deps);
  } catch (err) {
    deps.log?.('internal-error', { name: err instanceof Error ? err.name : 'unknown' });
    return fail(500, 'internal-error');
  }
}
