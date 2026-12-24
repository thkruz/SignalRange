/**
 * "Your data" in the profile window (#336), with a fake sign-in and a fake database: nothing leaves the machine.
 * Build first with PUBLIC_SUPABASE_URL=http://127.0.0.1:54321, PUBLIC_SUPABASE_ANON_KEY=local-e2e-anon-key and
 * PUBLIC_USER_API_URL=http://127.0.0.1:54322 (use E2E_DIST=dist-e2e-account to keep the normal bundle).
 * ACCOUNT_SHOT_DIR=<dir> also writes screenshots.
 */
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { bundleFlags } from '../utils/build-flags';

const API = 'http://127.0.0.1:54321';
const USER_API = 'http://127.0.0.1:54322';
const USER_ID = '7d1c3a52-0b0e-4c8f-9a52-3f6a9e1d2b44';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*, authorization',
  'Access-Control-Allow-Methods': '*',
  'Access-Control-Expose-Headers': 'content-range',
};
const flags = bundleFlags();
const SHOT_DIR = process.env.ACCOUNT_SHOT_DIR ?? '';

const b64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');

function fakeSession() {
  const exp = Math.floor(Date.now() / 1000) + 24 * 3600;
  const user = {
    id: USER_ID,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'operator@example.invalid',
    app_metadata: {},
    user_metadata: { name: 'Test Operator' },
    created_at: '2026-01-01T00:00:00Z',
  };
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER_ID, role: 'authenticated', aud: 'authenticated', exp })}.sig`,
    refresh_token: 'refresh',
    expires_in: 86400,
    expires_at: exp,
    token_type: 'bearer',
    user,
  };
}

const TABLES = ['user_achievements', 'checkpoints', 'scenario_progress', 'app_preferences', 'user_app_summary'];

async function installFakeDatabase(page: Page) {
  const rows = new Map(TABLES.map((t) => [t, [{ id: `${t}-1`, user_id: USER_ID, app_id: 'signalrange' }]]));
  let feedback = [{ id: 'report-1', user_id: USER_ID, message: 'Hello' }];
  const unexpected: string[] = [];
  const savesAfterDelete: string[] = [];
  const json = (body: unknown, headers = {}) => ({ status: 200, contentType: 'application/json', headers: { ...CORS, ...headers }, body: JSON.stringify(body) });

  await page.route(`${USER_API}/**`, (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (request.method() === 'PUT' && rows.get('checkpoints')?.length === 0) savesAfterDelete.push(request.url());
    if (request.url().endsWith('/checkpoint') && request.method() !== 'PUT') return route.fulfill({ ...json({ error: 'none' }), status: 404 });
    return route.fulfill(json({ scenarios: [], summary: {}, preferences: {}, achievements: [] }));
  });
  await page.route(`${API}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (url.pathname === '/auth/v1/user') return route.fulfill(json(fakeSession().user));
    if (url.pathname.endsWith('/rpc/signalrange_my_feedback')) return route.fulfill(json({ qa_feedback: feedback, feedback_developers: [], feedback_rate: [] }));
    if (url.pathname.endsWith('/rpc/signalrange_delete_my_feedback')) {
      feedback = [];
      return route.fulfill(json(1));
    }
    const table = url.pathname.replace('/rest/v1/', '');
    const isMine = url.searchParams.get('user_id') === `eq.${USER_ID}` && url.searchParams.get('app_id') === 'eq.signalrange';
    if (!rows.has(table) || !isMine) {
      unexpected.push(`${request.method()} ${url.pathname}`);
      return route.fulfill(json([]));
    }
    if (request.method() === 'DELETE') {
      rows.set(table, []);
      return route.fulfill({ status: 204, headers: CORS });
    }
    const found = rows.get(table)!;
    return route.fulfill(json(found, { 'content-range': `${found.length ? `0-${found.length - 1}` : '*'}/${found.length}` }));
  });
  return { rows, unexpected, savesAfterDelete, feedback: () => feedback };
}

test('a player downloads the data, then deletes it', async ({ page }) => {
  test.skip(!flags.supabaseLocal || !flags.userApiLocal, 'needs a bundle built with the local addresses, see the top of this file');
  await page.setViewportSize({ width: 1920, height: 1080 });
  const shot = async (name: string) => {
    if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
  };
  const db = await installFakeDatabase(page);
  await page.goto('/404-seed');
  await page.evaluate((s) => {
    localStorage.setItem('sb-auth', JSON.stringify(s));
    localStorage.setItem('signalrange.c3.quizHistory.v1', '[]');
  }, fakeSession());
  await page.goto('/');
  await expect(page.locator('.selection-loading-screen:visible')).toHaveCount(0, { timeout: 30_000 });

  await page.locator('#user-account__profile-btn').click();
  await page.getByRole('tab', { name: 'Account' }).click();
  await page.locator('#profile-data-status').scrollIntoViewIfNeeded();
  await shot('01-your-data');

  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#download-data-btn').click()]);
  const data = JSON.parse(readFileSync((await file.path())!, 'utf8'));
  expect(file.suggestedFilename()).toMatch(/^signalrange-my-data-\d{4}-\d{2}-\d{2}\.json$/u);
  expect(data.notIncluded).toEqual([]);
  for (const table of TABLES) expect(data.tables[`public.${table}`]).toHaveLength(1);
  expect(data.tables['signalrange_private.qa_feedback']).toHaveLength(1);
  expect(data.browser).toHaveProperty(['signalrange.c3.quizHistory.v1']);
  expect(JSON.stringify(data)).not.toContain('refresh_token');

  await page.locator('#delete-data-phrase').click();
  await page.keyboard.type('DELETE MY DATA');
  await expect(page.locator('#delete-data-phrase')).toHaveValue('DELETE MY DATA');
  await shot('02-phrase');
  await page.locator('#delete-data-btn').click();
  await expect(page.locator('#profile-status')).toContainText('Your SignalRange data is deleted');
  await shot('03-deleted');
  expect([...db.rows.values()].flat()).toEqual([]);
  expect(db.feedback()).toEqual([]);

  await page.getByRole('button', { name: 'Go to the start page' }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.locator('.selection-loading-screen:visible')).toHaveCount(0, { timeout: 30_000 });
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys).toContain('sb-auth');
  expect(keys.filter((k) => /^signalrange\.(?:checkpoint|records|c3)/u.test(k))).toEqual([]);
  expect(db.savesAfterDelete).toEqual([]);
  expect(db.unexpected).toEqual([]);
});
