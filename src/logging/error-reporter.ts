/** @file error-reporter - sends uncaught errors and rejected promises to the client-errors function, without personal data */
import { CONSENT_COOKIE } from '@app/analytics';
import { missionRuntime } from '@app/mission-runtime';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@app/user-account/supabase-client';
import { describeThrown, ERROR_LIMITS, type ErrorBatch, type ErrorReport, EXTERNAL_FILE, fingerprint } from './error-report-rules';

/** On when the build says that the function is deployed (PUBLIC_ERROR_REPORTS_LIVE). Off: no listener and no setting. */
export const ERROR_REPORTS_LIVE = typeof __ERROR_REPORTS_LIVE__ !== 'undefined' && __ERROR_REPORTS_LIVE__;
export const ERROR_ENDPOINT_PATH = '/functions/v1/client-errors';
/** Not one of the prefixes in account-data.ts: "Delete my data" must not switch reports on again. */
export const ERROR_REPORTS_KEY = 'sr-error-reports';
/** Reports per visit. One broken frame loop must not send thousands. */
const MAX_PER_VISIT = 10;
const FLUSH_MS = 3_000;

/** The player's switch wins. Without one, a "Decline" on the consent banner also means no reports. */
export function errorReportsOn(): boolean {
  try {
    const choice = localStorage.getItem(ERROR_REPORTS_KEY);
    if (choice !== null) return choice === 'on';
  } catch {
    // Without storage the choice cannot be read, so nothing is sent.
    return false;
  }
  return !document.cookie.split(/;\s*/u).includes(`${CONSENT_COOKIE}=denied`);
}

export function setErrorReports(on: boolean): void {
  try {
    localStorage.setItem(ERROR_REPORTS_KEY, on ? 'on' : 'off');
  } catch {
    // errorReportsOn() answers "off" without storage.
  }
}

/** Noise that tells nothing: aborted requests, the resize notice, and errors of other scripts that the browser hides. */
function isNoise(report: ErrorReport): boolean {
  if (report.name === 'AbortError' || report.message.startsWith('ResizeObserver loop') || report.message === 'Script error.') return true;
  return report.frames.length > 0 && report.frames.every((f) => f.file === EXTERNAL_FILE);
}

function missionOf(): Pick<ErrorReport, 'campaign' | 'scenarioId'> {
  const onMission = /^\/campaigns\/([a-z0-9-]+)(\/scenarios\/)?/u.exec(location.pathname);
  let scenarioId: string | null = null;
  try {
    if (onMission?.[2]) scenarioId = missionRuntime()?.ScenarioManager.getInstance().data?.id ?? null;
  } catch {
    // No mission is loaded.
  }
  return { campaign: onMission?.[1] ?? null, scenarioId };
}

export class ErrorReporter {
  private readonly session_ = crypto.randomUUID();
  private readonly seen_ = new Set<string>();
  private queue_: ErrorReport[] = [];
  private timer_: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly url_: string,
    private readonly key_: string,
    private readonly fetch_: (url: string, init: RequestInit) => Promise<unknown> = (url, init) => fetch(url, init)
  ) {}

  private readonly onError_ = (event: ErrorEvent): void => {
    // Without an error object the browser still gives the message and the place.
    this.add_('error', event.error ?? { name: 'Error', message: event.message, stack: event.filename ? `@${event.filename}:${event.lineno}:${event.colno}` : '' });
  };
  private readonly onRejection_ = (event: PromiseRejectionEvent): void => this.add_('rejection', event.reason);
  private readonly onHide_ = (): void => {
    if (document.visibilityState === 'hidden') this.flush();
  };

  start(): void {
    window.addEventListener('error', this.onError_);
    window.addEventListener('unhandledrejection', this.onRejection_);
    document.addEventListener('visibilitychange', this.onHide_);
  }

  stop(): void {
    window.removeEventListener('error', this.onError_);
    window.removeEventListener('unhandledrejection', this.onRejection_);
    document.removeEventListener('visibilitychange', this.onHide_);
    if (this.timer_ !== null) clearTimeout(this.timer_);
    this.timer_ = null;
  }

  /** Never throws: an error in here would report itself. */
  private add_(kind: ErrorReport['kind'], thrown: unknown): void {
    try {
      if (this.seen_.size >= MAX_PER_VISIT || !errorReportsOn()) return;
      const report: ErrorReport = { kind, ...describeThrown(thrown, location.origin), ...missionOf() };
      const id = fingerprint(report);
      if (isNoise(report) || this.seen_.has(id)) return;
      this.seen_.add(id);
      this.queue_.push(report);
      if (this.queue_.length >= ERROR_LIMITS.reportsPerBatch) this.flush();
      else this.timer_ ??= setTimeout(() => this.flush(), FLUSH_MS);
    } catch {
      // Losing a report is better than a second error.
    }
  }

  flush(): void {
    if (this.timer_ !== null) clearTimeout(this.timer_);
    this.timer_ = null;
    const reports = this.queue_;
    this.queue_ = [];
    // Asked again here: the player may have switched it off since.
    if (reports.length === 0 || !errorReportsOn()) return;
    const body: ErrorBatch = { session: this.session_, version: __APP_VERSION__, commit: __GIT_COMMIT_SHA__, reports };
    // The public key only, never the player's token. No retry: a lost report is not worth more traffic.
    this.fetch_(`${this.url_}${ERROR_ENDPOINT_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.key_}`, apikey: this.key_ },
      body: JSON.stringify(body),
      keepalive: true,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    }).catch(() => undefined);
  }
}

export function startErrorReports(): void {
  if (!ERROR_REPORTS_LIVE || !SUPABASE_URL || !SUPABASE_ANON_KEY) return;
  new ErrorReporter(SUPABASE_URL, SUPABASE_ANON_KEY).start();
}
