import { readFileSync } from 'node:fs';
import { cleanBatch, cleanMessage, describeThrown, type ErrorBatch, parseStack } from '@app/logging/error-report-rules';
import { ERROR_REPORTS_KEY, ErrorReporter, errorReportsOn, setErrorReports } from '@app/logging/error-reporter';
import { browserKeys } from '@app/user-account/account-data';

const ORIGIN = 'https://game.example';
const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/gu, '\n');

describe('error report rules', () => {
  it('the Edge Function has an identical copy', () => {
    expect(read('supabase/functions/_shared/error-report-rules.ts')).toBe(read('src/logging/error-report-rules.ts'));
  });

  it.each([
    [`Unexpected token 'J', "Jane Doe, 12"... is not valid JSON`, `Unexpected token 'J', <text>... is not valid JSON`],
    [`Unexpected token 'J', "Jane "the boss" D" is not valid JSON`, `Unexpected token 'J', <text>the boss<text> is not valid JSON`],
    [`Cannot read properties of undefined (reading 'gain')`, `Cannot read properties of undefined (reading 'gain')`],
    [`no profile 'Jane Doe'`, 'no profile <text>'],
    ['no profile `jane` left', 'no profile <text> left'],
    ['mail to jane.doe@mail.example failed', 'mail to <email> failed'],
    ['GET https://x.example/u/jane?token=1 failed', 'GET <url> failed'],
    ['call +1 (555) 010-9999 now', 'call +<number> now'],
    ['key eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc bad', 'key <token>.abc bad'],
    ['first line\nsecond with a secret', 'first line'],
  ])('cleans %j', (raw, clean) => {
    expect(cleanMessage(raw)).toBe(clean);
    // The server cleans again what the client cleaned.
    expect(cleanMessage(clean)).toBe(clean);
  });

  it('is fast and short on hostile text', () => {
    const start = performance.now();
    for (const part of ['"', "'", 'a@', '1 ', 'http://', '‘']) expect(cleanMessage(part.repeat(500_000)).length).toBeLessThanOrEqual(300);
    for (const part of ['at a ', 'x://', '(((', 'at x (http://a:1:1']) parseStack(part.repeat(500_000), ORIGIN);
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it('reads V8, Firefox and Safari stacks and hides foreign files', () => {
    const v8 = `TypeError: x\n    at Panel.sync_ (${ORIGIN}/assets/app.1a2b.js?v=2:10:20)\n    at async ${ORIGIN}/campaigns/nats:3:4\n    at hook (chrome-extension://abcdef/inject.js:1:2)`;
    expect(parseStack(v8, ORIGIN)).toEqual([
      { fn: 'Panel.sync_', file: 'app.1a2b.js', line: 10, col: 20 },
      { fn: '<anonymous>', file: 'page', line: 3, col: 4 },
      { fn: 'hook', file: 'external', line: 1, col: 2 },
    ]);
    expect(parseStack(`sync_@${ORIGIN}/app.js:1:2\n@${ORIGIN}/app.js:3:4`, ORIGIN).map((f) => f.fn)).toEqual(['sync_', '<anonymous>']);
  });

  it('keeps no message text in the frames and no thrown text', () => {
    const message = `bad\n    at Jane Doe (${ORIGIN}/a.js:1:1)`;
    expect(JSON.stringify(describeThrown({ name: 'Error', message, stack: `Error: ${message}\n    at f (${ORIGIN}/a.js:2:2)` }, ORIGIN))).not.toContain('Jane');
    expect(describeThrown('Jane Doe', ORIGIN)).toEqual({ name: 'NonError', message: 'thrown value of type string', frames: [] });
  });

  it('refuses a batch that is not one', () => {
    const good = {
      session: crypto.randomUUID(),
      version: '2.0.0',
      commit: 'abc1234',
      reports: [{ kind: 'error', name: 'Jane Doe', message: 'm', frames: 'x', campaign: 'A B', scenarioId: 'nope' }],
    };
    expect(cleanBatch(good, () => false)?.reports[0]).toEqual({ kind: 'error', name: 'Error', message: 'm', frames: [], campaign: null, scenarioId: null });
    for (const bad of [null, [], { ...good, session: 'x' }, { ...good, version: 'x' }, { ...good, commit: 'x y' }, { ...good, reports: [] }, { ...good, reports: [{}] }])
      expect(cleanBatch(bad, () => true)).toBeNull();
  });
});

describe('error reporter', () => {
  const send = vi.fn((_url: string, _init: RequestInit) => Promise.resolve());
  const bodies = (): ErrorBatch[] => send.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as ErrorBatch);
  let reporter: ErrorReporter;
  const crash = (message: string): void => {
    window.dispatchEvent(new ErrorEvent('error', { error: Object.assign(new TypeError(message), { stack: `at f (${location.origin}/app.js:1:2)` }) }));
  };
  const reject = (reason: unknown): void => {
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('__APP_VERSION__', '2.0.0');
    vi.stubGlobal('__GIT_COMMIT_SHA__', 'abc1234');
    localStorage.clear();
    setErrorReports(true);
    send.mockClear();
    reporter = new ErrorReporter('https://db.example', 'public-key', send);
    reporter.start();
  });
  afterEach(() => {
    reporter.stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    window.history.replaceState(null, '', '/');
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store
    document.cookie = 'sr_analytics_consent=; Max-Age=0; Path=/';
  });

  it('sends errors and rejections together, with version and campaign, and with the public key only', () => {
    window.history.replaceState(null, '', '/campaigns/nats/scenarios/nats-scenario1');
    crash('a');
    reject({ name: 'RangeError', message: 'b' });
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3_000);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe('https://db.example/functions/v1/client-errors');
    expect(init).toMatchObject({ credentials: 'omit', keepalive: true, headers: { Authorization: 'Bearer public-key' } });
    const [body] = bodies();
    expect(cleanBatch(body, () => true)).toEqual(body);
    expect(body).toMatchObject({ version: '2.0.0', commit: 'abc1234' });
    expect(body.reports.map((r) => [r.kind, r.name, r.campaign])).toEqual([
      ['error', 'TypeError', 'nats'],
      ['rejection', 'RangeError', 'nats'],
    ]);
  });

  it('sends one place once, and at most ten in a visit', () => {
    for (let i = 0; i < 100; i++) crash('same');
    vi.runAllTimers();
    expect(bodies().flatMap((b) => b.reports)).toHaveLength(1);
    for (let i = 0; i < 100; i++) crash(`e${i}`);
    vi.runAllTimers();
    expect(bodies().flatMap((b) => b.reports)).toHaveLength(10);
  });

  it('leaves out noise', () => {
    reject(new DOMException('gone', 'AbortError'));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
    reject({ name: 'Error', message: 'x', stack: 'at f (chrome-extension://abc/x.js:1:1)' });
    vi.runAllTimers();
    expect(send).not.toHaveBeenCalled();
  });

  it('the player can turn it off, also for a report that waits', () => {
    crash('a');
    setErrorReports(false);
    crash('b');
    vi.runAllTimers();
    expect(send).not.toHaveBeenCalled();
    // "Delete my data" clears the browser keys of the game; this choice must stay.
    expect(browserKeys('me')).not.toContain(ERROR_REPORTS_KEY);
  });

  it('sends nothing before the player allows it, also with an analytics consent from another site', () => {
    localStorage.clear();
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store
    document.cookie = 'sr_analytics_consent=granted; Path=/';
    expect(errorReportsOn()).toBe(false);
    crash('a');
    vi.runAllTimers();
    expect(send).not.toHaveBeenCalled();
    setErrorReports(true);
    crash('b');
    vi.runAllTimers();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a failed request does not become a new report', async () => {
    send.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')));
    crash('a');
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
