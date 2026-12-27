import assert from 'node:assert/strict';
import type { ErrorBatch } from '../_shared/error-report-rules.ts';
import { type Deps, handleClientErrors, MAX_BODY_BYTES, type SubmitResult } from './handler.ts';

const REPORT = { kind: 'error', name: 'TypeError', message: 'x is not a function', frames: [{ fn: 'run', file: 'app.js', line: 1, col: 2 }], campaign: 'nats', scenarioId: 'nats-scenario1' };
const BATCH = { session: '0f8fad5b-d9cb-469f-a165-70867728950e', version: '2.0.0', commit: 'abc1234', reports: [REPORT] };

function fake(result: SubmitResult = { allowed: true, stored: 1 }) {
  const stored: ErrorBatch[] = [];
  const logs: unknown[] = [];
  const deps: Deps = {
    isRegisteredScenario: (id) => id === 'nats-scenario1',
    submit: (batch) => {
      if (result.allowed) stored.push(batch);
      return Promise.resolve(result);
    },
    log: (...line) => logs.push(line),
  };
  return { deps, stored, logs };
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('http://edge.test/client-errors', {
    method: 'POST',
    body: text,
    headers: { 'content-type': 'application/json', 'content-length': String(text.length), 'x-forwarded-for': '203.0.113.9', ...headers },
  });
}

Deno.test('stores one report with build and mission', async () => {
  const { deps, stored } = fake();
  const res = await handleClientErrors(post(BATCH), deps);
  assert.equal(res.status, 200);
  assert.deepEqual(stored, [BATCH]);
});

Deno.test('cleans what a hostile client did not clean, and drops unknown keys', async () => {
  const { deps, stored, logs } = fake();
  const res = await handleClientErrors(post({ ...BATCH, email: 'a@b.example', reports: [{ ...REPORT, message: 'bad "Jane Doe" jane@mail.example', user: 'jane', scenarioId: '__proto__' }] }), deps);
  assert.equal(res.status, 200);
  const text = JSON.stringify([stored, logs]).toLowerCase();
  for (const leak of ['jane', 'b.example', '203.0.113.9', '__proto__']) assert.ok(!text.includes(leak), leak);
  assert.equal(stored[0].reports[0].scenarioId, null);
});

Deno.test('passes the limit on with Retry-After', async () => {
  const { deps } = fake({ allowed: false, scope: 'hour', retryAfterSec: 90 });
  const res = await handleClientErrors(post(BATCH), deps);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('retry-after'), '90');
});

Deno.test('refuses other methods, types, sizes and shapes before it stores anything', async () => {
  const { deps, stored } = fake();
  const status = async (req: Request) => (await handleClientErrors(req, deps)).status;
  assert.equal(await status(new Request('http://edge.test', { method: 'OPTIONS' })), 204);
  assert.equal(await status(new Request('http://edge.test')), 405);
  assert.equal(await status(post(BATCH, { 'content-type': 'text/plain' })), 415);
  assert.equal(await status(post(BATCH, { 'content-length': String(MAX_BODY_BYTES + 1) })), 413);
  assert.equal(await status(post('x'.repeat(MAX_BODY_BYTES + 1), { 'content-length': '10' })), 413);
  assert.equal(await status(post('{')), 400);
  assert.equal(await status(post({ ...BATCH, session: 'me' })), 400);
  assert.equal(await status(post({ ...BATCH, reports: Array(6).fill(REPORT) })), 400);
  assert.equal(stored.length, 0);
});

Deno.test('a database error gives 500 without its text', async () => {
  const { deps } = fake();
  deps.submit = () => Promise.reject(new Error('secret table'));
  const res = await handleClientErrors(post(BATCH), deps);
  assert.equal(res.status, 500);
  assert.ok(!(await res.text()).includes('secret'));
});
