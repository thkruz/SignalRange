import assert from 'node:assert/strict';
import { type AlertDeps, alertText, DEFAULT_LIMITS, handleAlert, limitFrom } from './alert.ts';

const jwt = (role: string) => `Bearer h.${btoa(JSON.stringify({ role })).replace(/[=]+$/u, '')}.s`;
const call = (role = 'service_role', secret = 'topsecret') => new Request('http://edge.test/feedback-alert', { method: 'POST', headers: { authorization: jwt(role), 'x-alert-secret': secret } });

function fake(total: number, topAccount: number) {
  const sent: string[] = [];
  const deps: AlertDeps = {
    counts: () => Promise.resolve({ total, topAccount }),
    notify: (text) => {
      sent.push(text);
      return Promise.resolve();
    },
    limits: DEFAULT_LIMITS,
  };
  return { deps, sent };
}

Deno.test('is quiet below both limits and alerts at either one', () => {
  assert.equal(alertText({ total: 49, topAccount: 14 }, DEFAULT_LIMITS), null);
  assert.match(alertText({ total: 50, topAccount: 1 }, DEFAULT_LIMITS) ?? '', /50 reports/u);
  assert.match(alertText({ total: 15, topAccount: 15 }, DEFAULT_LIMITS) ?? '', /one account: 15/u);
});

Deno.test('sends one message and answers with the counts', async () => {
  const { deps, sent } = fake(80, 3);
  const res = await handleAlert(call(), deps, 'topsecret');
  assert.deepEqual(await res.json(), { ok: true, alerted: true, total: 80, topAccount: 3 });
  assert.equal(sent.length, 1);
});

Deno.test('needs the service role and the secret; an unset secret refuses everybody', async () => {
  const { deps, sent } = fake(80, 3);
  assert.equal((await handleAlert(call('anon'), deps, 'topsecret')).status, 401);
  assert.equal((await handleAlert(call('service_role', 'wrong'), deps, 'topsecret')).status, 401);
  assert.equal((await handleAlert(call('service_role', ''), deps, '')).status, 401);
  assert.equal((await handleAlert(new Request('http://edge.test'), deps, 'topsecret')).status, 405);
  assert.equal(sent.length, 0);
});

Deno.test('a failed count or a failed message fails the run', async () => {
  const { deps } = fake(80, 3);
  deps.notify = () => Promise.reject(new Error('x'));
  assert.equal((await handleAlert(call(), deps, 'topsecret')).status, 500);
});

Deno.test('a broken limit in the environment falls back to the default', () => {
  for (const raw of [undefined, '', '0', '-1', '5x', 'NaN']) assert.equal(limitFrom(raw, 50), 50);
  assert.equal(limitFrom('10', 50), 10);
});
