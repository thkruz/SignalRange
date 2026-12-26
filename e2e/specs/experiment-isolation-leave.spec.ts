import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BrowserContext, expect, type Page, type Request, type Route, test } from '@playwright/test';
import { addPartByDrag, benchPoint, mouseDrag, station } from '../utils/bench-build-helpers';

/**
 * Experiment isolation, signed in: entering an experiment, changing the station, starting audio and LEAVING
 * (by either Leave path) writes nothing. The session is mocked at the network boundary (a fake JWT in
 * localStorage['sb-auth'] and an in-memory cloud-save backend), seeded with a campaign checkpoint and a
 * sandbox checkpoint + loadout. Everything the page and the browser keep is snapshotted before and after
 * and must be identical, and no request other than GET/HEAD may leave the page.
 *
 * Leave path A: the SDR program's menu bar, button "Leave experiment" (#ham-console-leave), then "Yes, leave".
 * Leave path B: the bench session tag, button "Leave" (.experiment-session-tag__controls__leave), then "Yes, leave".
 * Both call ExperimentPage.leaveExperiment: close the immersive views, navigate to "/" (campaign selection).
 *
 * This spec does not use the shared fixture: that fixture clears localStorage on every page load, which
 * would remove the seeded session.
 */
test.use({ viewport: { width: 1366, height: 768 } });
test.describe.configure({ mode: 'serial' });

const USER_ID = '00000000-0000-4000-8000-0000000000a1';
const SEED = JSON.parse(readFileSync(join(process.cwd(), 'e2e', 'fixtures', 'experiment-isolation', 'seed.json'), 'utf8')) as Record<
  string,
  { checkpoint: { id: string }; pending: boolean }
>;
const b64 = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');

function fakeSession(): object {
  const exp = Math.floor(Date.now() / 1000) + 24 * 3600;
  const user = {
    id: USER_ID,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'isolation-test@example.invalid',
    app_metadata: { provider: 'email' },
    user_metadata: {},
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER_ID, aud: 'authenticated', role: 'authenticated', exp, email: user.email })}.sig`;

  return { access_token: jwt, refresh_token: 'fake-refresh', token_type: 'bearer', expires_in: 86400, expires_at: exp, user };
}

/** The mocked cloud-save backend: stateful, so a write would show up in `store` */
function makeBackend(): {
  store: { checkpoints: Record<string, unknown>; progress: Record<string, unknown>; other: Record<string, unknown> };
  install: (c: BrowserContext) => Promise<void>;
} {
  const store = {
    checkpoints: Object.fromEntries(Object.entries(SEED).map(([id, e]) => [id, { ...e.checkpoint, id: `cp-${id}` }])) as Record<string, unknown>,
    progress: {} as Record<string, unknown>,
    other: {} as Record<string, unknown>,
  };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const handler = async (route: Route): Promise<void> => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const body = req.postData();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const m = url.pathname.match(/\/scenarios\/([^/]+)\/checkpoint$/u);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (method === 'HEAD') return route.fulfill({ status: store.checkpoints[id] ? 200 : 404, headers: cors });
      if (method === 'GET') {
        const c = store.checkpoints[id];

        return route.fulfill({ status: c ? 200 : 404, headers: cors, contentType: 'application/json', body: JSON.stringify(c ?? { error: 'not found' }) });
      }
      if (method === 'PUT') {
        store.checkpoints[id] = { id: `cp-${id}`, userId: USER_ID, scenarioId: id, ...JSON.parse(body ?? '{}'), updatedAt: 'written' };

        return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(store.checkpoints[id]) });
      }
      if (method === 'DELETE') {
        delete store.checkpoints[id];

        return route.fulfill({ status: 204, headers: cors });
      }
    }
    if (url.pathname === '/auth/v1/user')
      return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify((fakeSession() as { user: object }).user) });
    if (method === 'GET' && url.pathname.endsWith('/scenarios/progress')) {
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify({ scenarios: Object.values(store.progress), summary: { totalScenarios: 0, completedScenarios: 0 } }),
      });
    }
    if (method === 'GET') return route.fulfill({ status: 404, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: 'not found' }) });
    store.other[`${method} ${url.pathname}`] = body;

    return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '{}' });
  };

  return {
    store,
    install: async (context) => {
      await context.route('https://user.keeptrack.space/**', handler);
      await context.route('https://*.supabase.co/**', handler);
    },
  };
}

interface Snapshot {
  local: Record<string, string>;
  session: Record<string, string>;
  idb: Record<string, unknown>;
  caches: string[];
  serviceWorkers: number;
  cookies: unknown;
  cloud: unknown;
}

/** Everything the browser keeps for the origin, plus the mocked cloud store */
async function snapshot(page: Page, context: BrowserContext, cloud: object): Promise<Snapshot> {
  const inPage = await page.evaluate(async () => {
    const local: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) as string;
      local[k] = localStorage.getItem(k) as string;
    }
    const session: Record<string, string> = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i) as string;
      session[k] = sessionStorage.getItem(k) as string;
    }
    const idb: Record<string, unknown> = {};
    for (const { name } of (await indexedDB.databases?.()) ?? []) {
      if (!name) continue;
      idb[name] = await new Promise((resolve) => {
        const rq = indexedDB.open(name);
        rq.onerror = () => resolve('open error');
        rq.onsuccess = async () => {
          const db = rq.result;
          const out: Record<string, unknown> = { version: db.version, stores: {} };
          for (const s of Array.from(db.objectStoreNames)) {
            (out.stores as Record<string, unknown>)[s] = await new Promise((res) => {
              const tx = db.transaction(s, 'readonly');
              const st = tx.objectStore(s);
              const ks = st.getAllKeys();
              const vs = st.getAll();
              tx.oncomplete = () => res(ks.result.map((k, i) => [String(k), JSON.stringify(vs.result[i])]));
              tx.onerror = () => res('tx error');
            });
          }
          db.close();
          resolve(out);
        };
      });
    }
    const caches = (await globalThis.caches?.keys?.()) ?? [];
    const serviceWorkers = (await navigator.serviceWorker?.getRegistrations?.())?.length ?? 0;

    return { local, session, idb, caches, serviceWorkers };
  });

  return { ...inPage, cookies: await context.cookies(), cloud: JSON.parse(JSON.stringify(cloud)) };
}

const home = (page: Page) => page.locator('.continue-label', { hasText: 'Resume mission' });

/** Real-time guard against late debounced or asynchronous writes. Settle, then take a snapshot and fail if it differs from the baseline or if any write request left the page */
async function expectIsolated(page: Page, context: BrowserContext, cloud: object, before: Snapshot, writes: string[], label: string): Promise<void> {
  await page.waitForTimeout(2500);
  const after = await snapshot(page, context, cloud);
  expect(after, `${label}: storage, cookies, caches and cloud store identical to before`).toEqual(before);
  expect(writes, `${label}: no request other than GET/HEAD`).toEqual([]);
}

async function expectBackHomeWithResume(page: Page): Promise<void> {
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30000 }).toBe('/');
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toBeHidden();
  await expect(page.getByTestId('ham-bench-dev-laptop')).toBeHidden();
  await expect(home(page)).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.continue-copy')).toContainText('The First Signal');
}

const canvas = (page: Page) => page.getByTestId('ham-spectrum-sdr-canvas');

test('leaving an experiment writes nothing, by either Leave path, and re-entry starts from the authored state', async ({ page, context }) => {
  test.setTimeout(240000);
  const backend = makeBackend();
  await backend.install(context);
  const writes: string[] = [];
  context.on('request', (req: Request) => {
    if (!['GET', 'HEAD'].includes(req.method())) writes.push(`${req.method()} ${req.url().slice(0, 160)}`);
  });

  // Seed a signed-in state: session, the campaign checkpoint, the sandbox checkpoint and its saved loadout
  await page.goto('/');
  await page.evaluate(
    ([session, seed]) => {
      localStorage.setItem('sb-auth', JSON.stringify(session));
      localStorage.setItem('sandbox-loadout:ham-sdr-sandbox', JSON.stringify({ stations: { 0: { antenna: 'KU_PHASED_ARRAY_UT' } } }));
      for (const [id, entry] of Object.entries(seed as Record<string, unknown>)) {
        localStorage.setItem(`signalrange.checkpoint.v1:00000000-0000-4000-8000-0000000000a1:${id}`, JSON.stringify(entry));
      }
    },
    [fakeSession(), SEED] as const
  );
  await page.reload();
  await expectBackHomeWithResume(page);
  await page.waitForTimeout(3000);
  const before = await snapshot(page, context, backend.store);
  expect(Object.keys(before.local).sort(), 'seed present').toEqual([
    'sandbox-loadout:ham-sdr-sandbox',
    'sb-auth',
    `signalrange.checkpoint.v1:${USER_ID}:ham-sdr-sandbox`,
    `signalrange.checkpoint.v1:${USER_ID}:ham-tech-s01`,
  ]);
  expect(Object.keys(backend.store.checkpoints).sort()).toEqual(['ham-sdr-sandbox', 'ham-tech-s01']);
  writes.length = 0;

  // 1. HTQRV: change the SDR settings, start audio, Leave path A (SDR menu bar)
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('HTQRV');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(canvas(page)).toBeVisible({ timeout: 60000 });
  const authored = {
    filterHz: await canvas(page).getAttribute('data-filter-hz'),
    tunedHz: await canvas(page).getAttribute('data-tuned-hz'),
    spanHz: await canvas(page).getAttribute('data-span-hz'),
  };
  expect(authored.filterHz).toBe('15000');
  await page.getByTestId('ham-sdr-sdr-bw-3000').click();
  await expect(canvas(page)).toHaveAttribute('data-filter-hz', '3000');
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(page.getByTestId('ham-sdr-sdr-audio-start')).toContainText('Stop audio');
  await page.waitForTimeout(2500);
  await page.locator('#ham-console-leave').click();
  await expect(page.getByText('Leave the experiment? The station is not saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Yes, leave' }).click();
  await expectBackHomeWithResume(page);
  await expectIsolated(page, context, backend.store, before, writes, 'HTQRV leave path A');

  // 2. Re-enter by code through the app (no page reload): the authored state, not the settings from step 1
  await page.getByText('Backyard Operator', { exact: true }).first().click();
  await page
    .getByRole('button', { name: /Enter campaign/iu })
    .first()
    .click();
  await page
    .locator('.selection-phase-toggle', { hasText: /free play/iu })
    .first()
    .click();
  await page.getByText("Riley's Backyard", { exact: false }).first().click();
  await page.getByText('Enter experiment code').first().click();
  await page.getByLabel('Experiment code').fill('HTQRV');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(canvas(page)).toBeVisible({ timeout: 60000 });
  await expect(canvas(page)).toHaveAttribute('data-filter-hz', authored.filterHz as string);
  await expect(canvas(page)).toHaveAttribute('data-tuned-hz', authored.tunedHz as string);
  await expect(canvas(page)).toHaveAttribute('data-span-hz', authored.spanHz as string);
  await expect(page.getByTestId('ham-sdr-sdr-audio-start')).toContainText('Start audio');
  // Change something again, then Leave path B: Escape closes the SDR program, the bench session tag has Leave
  await page.getByTestId('ham-sdr-sdr-bw-6000').click();
  await expect(canvas(page)).toHaveAttribute('data-filter-hz', '6000');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ham-bench-dev-laptop')).toBeVisible();
  await page.locator('.experiment-session-tag__controls__leave').click();
  await expect(page.getByText('Leave the experiment? The station is not saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Yes, leave' }).click();
  await expectBackHomeWithResume(page);
  await expectIsolated(page, context, backend.store, before, writes, 'HTQRV leave path B');

  // 3. Open bench PDKW4: add a part, take it away again, Leave (bench session tag)
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('PDKW4');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(page.getByTestId('ham-bench-dev-laptop')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('ham-bench-drawer-handle')).toBeVisible();
  const ant = await addPartByDrag(page, 'vertical', await benchPoint(page, 0.45, 0.45));
  const drawer = await page.getByTestId('ham-bench-drawer').boundingBox();
  const body = await page.getByTestId(`ham-bench-dev-${ant}`).boundingBox();
  if (!drawer || !body) throw new Error('drawer or part not drawn');
  await mouseDrag(page, { x: body.x + body.width / 2, y: body.y + 20 }, { x: drawer.x + drawer.width * 0.6, y: drawer.y + drawer.height / 2 });
  await expect.poll(async () => (await station(page)).devices.some((d) => d.id === ant)).toBe(false);
  await page.locator('.experiment-session-tag__controls__leave').click();
  await page.getByRole('button', { name: 'Yes, leave' }).click();
  await expectBackHomeWithResume(page);
  await expectIsolated(page, context, backend.store, before, writes, 'PDKW4 leave');
});
