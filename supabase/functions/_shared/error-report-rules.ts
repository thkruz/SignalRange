/**
 * What a crash report may hold. Pure TypeScript without imports, so the client and the `client-errors` Edge Function
 * run identical code (test/logging/error-reports-drift.test.ts compares the copies).
 *
 * A report never says who the player is and holds nothing the player typed: quoted text, addresses, mail addresses,
 * ids and long numbers are taken out of the message, and the stack is rebuilt from names, files and line numbers.
 */
export interface ErrorFrame {
  fn: string;
  file: string;
  line: number;
  col: number;
}

export interface ErrorReport {
  kind: 'error' | 'rejection';
  name: string;
  message: string;
  frames: ErrorFrame[];
  campaign: string | null;
  scenarioId: string | null;
}

export interface ErrorBatch {
  session: string;
  version: string;
  commit: string;
  reports: ErrorReport[];
}

export const ERROR_LIMITS = { message: 300, frames: 15, reportsPerBatch: 5 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.-]{1,64})?$/u;
/** `unknown` is what a build without git says */
const COMMIT = /^(?:[0-9a-f]{7,40}|unknown)$/iu;
const NAME = /^[A-Za-z_$][\w$]{0,59}$/u;
const FUNCTION = /^[\w$.<>[\] ]{1,80}$/u;
const FILE = /^[\w.-]{1,80}\.m?js$/u;
const SLUG = /^[a-z0-9-]{1,64}$/u;
/** Files that are not ours: a browser extension or another site. Their address is never sent. */
export const EXTERNAL_FILE = 'external';
export const PAGE_FILE = 'page';

/** Scan cap: longer input is cut before any pattern runs. */
const SCAN = 2_000;

export function cleanMessage(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return (
    raw
      .slice(0, SCAN)
      .split('\n', 1)[0]
      // Each of these can hold something that was typed. A single quote around one plain name is code: (reading 'gain').
      .replace(/"[^"]*(?:"|$)|`[^`]*(?:`|$)|“[^”]*(?:”|$)|‘[^’]*(?:’|$)/gu, '<text>')
      .replace(/'([^']*)(?:'|$)/gu, (whole, inner: string) => (/^[\w$.#:-]{1,40}$/u.test(inner) && !/\d{5}/u.test(inner) ? whole : '<text>'))
      .replace(/[^\s@<>]{1,100}@[^\s@<>]{1,100}/gu, '<email>')
      .replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/\S+/giu, '<url>')
      .replace(/[\w+/=-]{24,}/gu, '<token>')
      .replace(/\d[\d .()-]{4,}\d/gu, '<number>')
      .replace(/[^\u0020-\u007E]/gu, '?')
      .replace(/\s+/gu, ' ')
      .trim()
      .slice(0, ERROR_LIMITS.message)
  );
}

function fileOf(url: string, origin: string): string {
  if (!url.startsWith(`${origin}/`)) return EXTERNAL_FILE;
  const last = url.slice(origin.length).split(/[?#]/u, 1)[0].split('/').pop() ?? '';
  return FILE.test(last) ? last : PAGE_FILE;
}

/** Frames of a V8, Firefox or Safari stack. The first line of a V8 stack repeats the message, so only frame lines count. */
export function parseStack(stack: unknown, origin: string): ErrorFrame[] {
  if (typeof stack !== 'string') return [];
  const frames: ErrorFrame[] = [];
  for (const raw of stack.slice(0, 20_000).split('\n')) {
    if (frames.length >= ERROR_LIMITS.frames) break;
    const text = raw.trim();
    const place = /^(.*?)\(?((?:[a-z][a-z-]*:\/\/)[^\s()]+):(\d{1,7}):(\d{1,7})\)?$/iu.exec(text);
    if (!place) continue;
    const [, before, url, line, col] = place;
    const isV8 = /^at(?:\s|$)/u.test(before);
    if (!isV8 && before !== '' && !before.endsWith('@')) continue;
    const fn = (isV8 ? before.slice(2) : before.slice(0, -1)).replace(/^\s*async\s/u, '').trim();
    frames.push({ fn: FUNCTION.test(fn) ? fn : '<anonymous>', file: fileOf(url, origin), line: Number(line), col: Number(col) });
  }
  return frames;
}

/** Same error, same place: sent once per visit */
export const fingerprint = (r: ErrorReport): string => `${r.name}|${r.message}|${r.frames[0] ? `${r.frames[0].file}:${r.frames[0].line}:${r.frames[0].col}` : ''}`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPlace = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 10_000_000;

function cleanFrame(raw: unknown): ErrorFrame | null {
  if (!isObject(raw) || !isPlace(raw.line) || !isPlace(raw.col)) return null;
  const fn = typeof raw.fn === 'string' && FUNCTION.test(raw.fn) ? raw.fn : '<anonymous>';
  const file = typeof raw.file === 'string' && (raw.file === PAGE_FILE || FILE.test(raw.file)) ? raw.file : EXTERNAL_FILE;
  return { fn, file, line: raw.line, col: raw.col };
}

/** Rebuilds a batch key by key. Null when it is not a batch; anything unknown inside is dropped. */
export function cleanBatch(raw: unknown, isScenario: (id: string) => boolean): ErrorBatch | null {
  if (!isObject(raw)) return null;
  const { session, version, commit, reports } = raw;
  if (typeof session !== 'string' || !UUID.test(session)) return null;
  if (typeof version !== 'string' || !VERSION.test(version) || typeof commit !== 'string' || !COMMIT.test(commit)) return null;
  if (!Array.isArray(reports) || reports.length === 0 || reports.length > ERROR_LIMITS.reportsPerBatch) return null;
  const clean: ErrorReport[] = [];
  for (const r of reports) {
    if (!isObject(r) || (r.kind !== 'error' && r.kind !== 'rejection')) return null;
    const frames = Array.isArray(r.frames) ? r.frames.slice(0, ERROR_LIMITS.frames).map(cleanFrame) : [];
    clean.push({
      kind: r.kind,
      name: typeof r.name === 'string' && NAME.test(r.name) ? r.name : 'Error',
      message: cleanMessage(r.message),
      frames: frames.filter((f): f is ErrorFrame => f !== null),
      campaign: typeof r.campaign === 'string' && SLUG.test(r.campaign) ? r.campaign : null,
      scenarioId: typeof r.scenarioId === 'string' && r.scenarioId.length <= 128 && isScenario(r.scenarioId) ? r.scenarioId : null,
    });
  }
  return { session, version, commit, reports: clean };
}

/** The error part of a report from whatever was thrown. A thrown value that is not an Error may be anything, so only its type is kept. */
export function describeThrown(value: unknown, origin: string): Pick<ErrorReport, 'name' | 'message' | 'frames'> {
  if (isObject(value) && typeof value.message === 'string') {
    const name = typeof value.name === 'string' && NAME.test(value.name) ? value.name : 'Error';
    // A V8 stack starts with the message. It goes first, so no line of it can pass for a frame.
    const stack = typeof value.stack === 'string' && value.message !== '' ? value.stack.replace(value.message, () => '') : value.stack;
    return { name, message: cleanMessage(value.message), frames: parseStack(stack, origin) };
  }
  return { name: 'NonError', message: `thrown value of type ${value === null ? 'null' : typeof value}`, frames: [] };
}
