import { expect, type Locator, type Page, test } from '@playwright/test';
import { advanceUntil, installCampaignClock, nextPaint, simAdvance, waitForClock } from './test-clock';

/**
 * UI drivers for Campaign 6 "Frontline Signals" (campaign id `frontline`).
 *
 * Each helper replaces one service call from the scenario's completion test
 * (test/campaigns/frontline-sNN-completion.test.ts, the `acts` map) with what a
 * player does in the Site tab:
 *
 *   svc.plant.inspect(id)                  -> plantInspect(page, id)
 *   svc.plant.<verb>(id) (wiggle, feel...) -> plantVerb(page, verb, id)
 *   services.takeSample(svc, layer, via)   -> servicesTakeSample(page, svc, layer, via)
 *   workloads.start(card, svc)             -> workloadsStart(page, card, svc)
 *   workloads.waitForRun(runId)            -> workloadsWaitForRun(page, runId)
 *   records.submit(formId, input)          -> recordsSubmit(page, formId, input)
 *   (status-check quiz)                    -> answerStatusCheck(page, answerText)
 *   (objective engine)                     -> waitForObjective(page, objectiveId)
 *
 * Rules: real clicks and keys only, never `force: true`. page.evaluate is used
 * only to read state (window.__fieldStatus, window.debugObjective) and for the
 * clock dev hook window.advanceClock. Visibility is judged with
 * checkVisibility() (opacity aware), never innerText.
 */

export type ServiceLayer = 'power' | 'local' | 'registration' | 'account' | 'provider' | 'application';
export type SampleVia = 'device-indicator' | 'local-probe' | 'terminal-app' | 'pilot-report' | 'provider-portal' | 'endpoint-report' | 'workload-run';
export type PlantVerb = 'inspect' | 'wiggle' | 'feel' | 'reseat' | 'tighten' | 'seal' | 'swap' | 'powerCycle' | 'refuel' | 'setMode' | 'clearSnow' | 'removeNet' | 'reroute';

/** Set FRONTLINE_QA_PROBE=1 (run-c6.mjs --probe) to keep going past an objective that does not complete, so later helpers still get exercised. */
export const PROBE_MODE = process.env.FRONTLINE_QA_PROBE === '1';

/**
 * Where a plant id is reached in the camp Site view: the hotspot that opens its
 * close-up and the interaction point inside it. `view` is the side of the tent
 * the hotspot is on; going outside costs one of the three camp trips.
 * Add entries here when a scenario touches a new part (dump the close-up's
 * `[data-target]` points to find them).
 */
export const CAMP_PART_LOCATIONS: Record<string, { view: 'inside' | 'outside'; hotspot: string; target: string }> = {
  'power-station': { view: 'inside', hotspot: 'site-in-power-station', target: 'power-station' },
  'skylink-router': { view: 'inside', hotspot: 'site-in-router', target: 'skylink-router' },
  'router:dc': { view: 'inside', hotspot: 'site-in-router', target: 'router:dc' },
  'skylink-cable:router': { view: 'inside', hotspot: 'site-in-router', target: 'skylink-cable:router' },
  laptop: { view: 'inside', hotspot: 'site-in-laptop', target: 'laptop' },
  'power-strip': { view: 'inside', hotspot: 'site-in-power-strip', target: 'power-strip' },
  'strip:router': { view: 'inside', hotspot: 'site-in-power-strip', target: 'strip:router' },
  'strip:modem': { view: 'inside', hotspot: 'site-in-power-strip', target: 'strip:modem' },
  'strip:in': { view: 'inside', hotspot: 'site-in-power-strip', target: 'strip:in' },
  'vsat-modem': { view: 'inside', hotspot: 'site-in-vsat-modem', target: 'vsat-modem' },
  'modem:dc': { view: 'inside', hotspot: 'site-in-vsat-modem', target: 'modem:dc' },
  'vsat-ifl:modem': { view: 'inside', hotspot: 'site-in-vsat-modem', target: 'vsat-ifl:modem' },
  'skylink-dish': { view: 'outside', hotspot: 'site-out-skylink-dish', target: 'skylink-dish' },
  'skylink-cable:dish': { view: 'outside', hotspot: 'site-out-skylink-dish', target: 'skylink-cable:dish' },
  generator: { view: 'outside', hotspot: 'site-out-generator', target: 'generator' },
  'generator:out': { view: 'outside', hotspot: 'site-out-generator', target: 'generator:out' },
  'skylink-cable': { view: 'outside', hotspot: 'site-out-skylink-cable', target: 'skylink-cable' },
};

/**
 * Forward site (Rautala, S9+): ONE outdoor scene, no tent, no trips. Hotspot ids are `site-fwd-*`,
 * close-up targets are the same ids as the camp ones. EuroSat parts (vsat-*) only show once the
 * scenario puts them in the inventory (S11+). The EuroSat modem is a region of the router close-up
 * (no scene hotspot); the SkyLink and EuroSat cables are drawn as hotspots (cable + IFL).
 * openPart / goToView choose this map when the Site scene image is the forward one (isForwardSite).
 */
export const FORWARD_PART_LOCATIONS: Record<string, { hotspot: string; target: string }> = {
  generator: { hotspot: 'site-fwd-generator', target: 'generator' },
  'generator:out': { hotspot: 'site-fwd-generator', target: 'generator:out' },
  'power-station': { hotspot: 'site-fwd-power-station', target: 'power-station' },
  'ps:ac-out': { hotspot: 'site-fwd-power-station', target: 'ps:ac-out' },
  'ps:dc-out': { hotspot: 'site-fwd-power-station', target: 'ps:dc-out' },
  'ps:in': { hotspot: 'site-fwd-power-station', target: 'ps:in' },
  laptop: { hotspot: 'site-fwd-laptop', target: 'laptop' },
  'power-strip': { hotspot: 'site-fwd-power-box', target: 'power-strip' },
  'strip:router': { hotspot: 'site-fwd-power-box', target: 'strip:router' },
  'strip:modem': { hotspot: 'site-fwd-power-box', target: 'strip:modem' },
  'strip:in': { hotspot: 'site-fwd-power-box', target: 'strip:in' },
  'skylink-router': { hotspot: 'site-fwd-router', target: 'skylink-router' },
  'router:dc': { hotspot: 'site-fwd-router', target: 'router:dc' },
  'skylink-cable:router': { hotspot: 'site-fwd-router', target: 'skylink-cable:router' },
  'vsat-modem': { hotspot: 'site-fwd-router', target: 'vsat-modem' },
  'modem:dc': { hotspot: 'site-fwd-router', target: 'modem:dc' },
  'vsat-ifl:modem': { hotspot: 'site-fwd-router', target: 'vsat-ifl:modem' },
  'skylink-dish': { hotspot: 'site-fwd-skylink-dish', target: 'skylink-dish' },
  'skylink-cable:dish': { hotspot: 'site-fwd-skylink-dish', target: 'skylink-cable:dish' },
  'skylink-cable': { hotspot: 'site-fwd-skylink-cable', target: 'skylink-cable' },
  'vsat-dish': { hotspot: 'site-fwd-vsat-dish', target: 'vsat-dish' },
  'vsat-lnb': { hotspot: 'site-fwd-vsat-lnb', target: 'vsat-lnb' },
  'vsat-feed': { hotspot: 'site-fwd-vsat-lnb', target: 'vsat-feed' },
  'vsat-ifl:lnb': { hotspot: 'site-fwd-vsat-lnb', target: 'vsat-ifl:lnb' },
  'vsat-ifl': { hotspot: 'site-fwd-vsat-ifl', target: 'vsat-ifl' },
};

// ---------------------------------------------------------------------------
// Page problems: uncaught errors, console errors, failed images, placeholder art
// ---------------------------------------------------------------------------

export interface PageProblems {
  pageErrors: string[];
  consoleErrors: string[];
  failedImages: string[];
  placeholderCards: string[];
}

/** True only for the exact path `/favicon.ico` (any host), never another file with a similar name */
export function isFaviconUrl(url: string): boolean {
  try {
    return new URL(url).pathname === '/favicon.ico';
  } catch {
    return false;
  }
}

/** Start collecting problems the spec fails on at the end. Call before the first navigation. */
export function collectPageProblems(page: Page): PageProblems {
  const p: PageProblems = { pageErrors: [], consoleErrors: [], failedImages: [], placeholderCards: [] };
  page.on('pageerror', (e) => p.pageErrors.push(e.message.slice(0, 300)));
  page.on('console', (m) => {
    if (m.type() === 'error') {
      // The browser asks for /favicon.ico on its own and the app ships none; ignore only that exact path
      if (/failed to load resource/iu.test(m.text()) && isFaviconUrl(m.location().url)) return;
      p.consoleErrors.push(m.text().slice(0, 300));
    }
  });
  page.on('requestfailed', (r) => {
    if (r.resourceType() === 'image') {
      p.failedImages.push(`${r.url()} (${r.failure()?.errorText ?? 'failed'})`);
    }
  });
  page.on('response', (r) => {
    if (r.request().resourceType() === 'image' && r.status() >= 400) {
      p.failedImages.push(`${r.url()} (HTTP ${r.status()})`);
    }
    if (/\/images\/placeholder\.png/u.test(r.url())) {
      p.placeholderCards.push(page.url());
    }
  });

  return p;
}

/** Attach the collected problems to the report and fail the test if there are any */
export async function expectNoPageProblems(problems: PageProblems): Promise<void> {
  await test.info().attach('page-problems.json', { body: JSON.stringify(problems, null, 2), contentType: 'application/json' });
  const lines = [
    ...problems.pageErrors.map((e) => `pageerror: ${e}`),
    ...problems.consoleErrors.map((e) => `console.error: ${e}`),
    ...problems.failedImages.map((e) => `image failed: ${e}`),
    ...problems.placeholderCards.map((e) => `placeholder card art on ${e}`),
  ];
  expect(lines, 'page problems during the run').toEqual([]);
}

/** Record a non-fatal QA note (layout or UI gap) that the run report lists */
export function note(text: string): void {
  test.info().annotations.push({ type: 'qa-note', description: text });
}

// ---------------------------------------------------------------------------
// Reading state (allowed: read-only hooks)
// ---------------------------------------------------------------------------

export interface FieldStatus {
  services: Record<string, Array<{ layer: ServiceLayer; status: string; reason?: string; freshness: unknown }>>;
  firedEvents: string[];
  flags: Record<string, unknown>;
  workloads: Array<{ id: string; card: string; service: string; status: string; invalidatedBy: string | null; startS?: number; endS?: number | null; power?: unknown }>;
  evidenceCount: number;
}

/** window.__fieldStatus(): layers, sample freshness, events, flags, workloads */
export async function readFieldStatus(page: Page): Promise<FieldStatus> {
  return page.evaluate(() => (window as unknown as { __fieldStatus: () => FieldStatus }).__fieldStatus());
}

interface ObjectiveDebug {
  isActive: boolean;
  isCompleted: boolean;
  conditions: Array<{ type: string; isSatisfied: boolean; evaluatesNow: boolean }>;
  error?: string;
}

/** window.debugObjective(id): the objective engine's live view of one objective */
export async function readObjective(page: Page, objectiveId: string): Promise<ObjectiveDebug> {
  return page.evaluate((id) => (window as unknown as { debugObjective: (i: string) => ObjectiveDebug }).debugObjective(id), objectiveId);
}

/** Jump the sim clock through the e2e dev hook (timers burn as if the player waited) */
export async function advanceClock(page: Page, ms: number): Promise<void> {
  await page.evaluate((d) => (window as unknown as { advanceClock: (n: number) => void }).advanceClock(d), ms);
  await simAdvance(page, 300);
}

// ---------------------------------------------------------------------------
// Generic input: click an element where a player could, else use the keyboard
// ---------------------------------------------------------------------------

/** In the 3D site markers cannot be picked while the camera walks; wait for it to arrive (at once with the painted views) */
export async function cameraStill(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const site = (window as unknown as { __site3d?: { status(): string; walking(): boolean } }).__site3d;

      return !site || (site.status() !== 'loading' && !site.walking());
    },
    undefined,
    { timeout: 60_000 }
  );
}

/**
 * Click `el` at a point where it is the top element (SVG hotspots overlap their
 * neighbours, so the bounding-box centre can belong to another one). When no
 * such point exists, focus it and press Enter, as a keyboard player would, and
 * note that a pointer could not reach it.
 */
export async function activate(page: Page, el: Locator, what: string, key: 'Enter' | 'Space' = 'Enter'): Promise<void> {
  await el.waitFor({ state: 'attached' });
  // A window in full view pauses the scene behind it, and a walk under way ends only afterwards
  if (!(await el.evaluate((node) => node.closest('dialog[open]') !== null))) await cameraStill(page);
  await el.evaluate((node) => (node as HTMLElement).scrollIntoView({ block: 'center', inline: 'nearest' }));
  const pt = await el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      return null;
    }
    for (const fy of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      for (const fx of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9]) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        const hit = document.elementFromPoint(x, y);
        if (hit && (hit === node || node.contains(hit))) {
          return { x, y };
        }
      }
    }

    return null;
  });
  if (pt) {
    await page.mouse.click(pt.x, pt.y);

    return;
  }
  const cover = await el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const owner = top?.closest('[id]');

    const cls = top && typeof top.className === 'string' && top.className ? `.${top.className.trim().split(/\s+/u).slice(0, 2).join('.')}` : '';

    return top ? `${top.tagName.toLowerCase()}${cls}${owner ? ` in #${owner.id}` : ''}` : 'nothing (off screen or zero size)';
  });
  note(`${what}: pointer blocked (covered by ${cover}); used keyboard (focus + ${key})`);
  // The hit shape inside a hotspot is not focusable; focus the tabbable ancestor so Enter cannot go to whatever held focus before
  await el.evaluate((node) => ((node.closest('[tabindex]') ?? node) as HTMLElement | SVGElement).focus());
  await page.keyboard.press(key);
}

/** Opacity-aware visibility, as a player sees it */
export async function isShown(el: Locator): Promise<boolean> {
  // evaluateAll does not wait for the node: a dialog that closes between a count and an evaluate is just "not shown"
  return el.evaluateAll((nodes) => nodes.length > 0 && (nodes[0] as Element).checkVisibility({ opacityProperty: true, visibilityProperty: true }));
}

// ---------------------------------------------------------------------------
// Opening the campaign and scenario
// ---------------------------------------------------------------------------

/**
 * Open Frontline from the scenario selection page (checks the card art is not
 * the placeholder), start scenario `n`, wait for the plant and objectives hooks,
 * then select the camp station and open the Site tab.
 */
export async function openFrontlineScenario(page: Page, n: number): Promise<void> {
  await installCampaignClock(page);
  await page.addInitScript(() => {
    const w = window as unknown as { AUTO_CLOSE_DIALOGS: boolean; UNLOCK_ALL_SCENARIOS: boolean };
    w.AUTO_CLOSE_DIALOGS = true;
    w.UNLOCK_ALL_SCENARIOS = true;
    if (!sessionStorage.getItem('frontline-qa-cleared')) {
      const display = localStorage.getItem('__SR_DISPLAY__');
      localStorage.clear();
      if (display) localStorage.setItem('__SR_DISPLAY__', display);
      sessionStorage.setItem('frontline-qa-cleared', '1');
    }
  });
  const id = `frontline-scenario${n}`;
  // These specs press parts with a cursor; one about mouse look sets the preference itself
  await page.addInitScript(() => {
    localStorage.__SR_DISPLAY__ ??= '{"lookAround":"drag"}';
  });
  await page.goto('/campaigns/frontline');
  const container = page.locator('#scenario-selection-page');
  await expect(container).toBeVisible({ timeout: 30000 });
  await expect(container).not.toHaveAttribute('aria-busy', 'true', { timeout: 30000 });
  const row = page.locator(`.scenario-list-item[data-scenario-id="${id}"]`);
  const toggle = page.locator('.selection-phase').filter({ has: row }).locator('.selection-phase-toggle');
  if ((await toggle.count()) > 0 && (await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await row.click();
  const card = page.locator(`.scenario-card[data-scenario-id="${id}"]`);
  const img = card.locator('.scenario-image img:not(.selection-art-outgoing)');
  await expect(img).toBeVisible();
  // Decode the selected card itself. A loaded placeholder must still fail the URL check below.
  const loaded = await img.evaluate(async (i: HTMLImageElement) => {
    await i.decode();
    return i.complete && i.naturalWidth > 0;
  });
  expect(loaded, `${id} card art loads`).toBe(true);
  const src = (await img.getAttribute('src')) ?? '';
  const now = await img.evaluate((i: HTMLImageElement) => i.currentSrc);
  expect(`${src} ${now}`, `${id} card shows its own art, not the placeholder`).not.toContain('placeholder');
  await card.locator('.btn-start').click();
  await page.waitForURL(new RegExp(`/campaigns/frontline/scenarios/${id}$`, 'u'), { timeout: 30000 });
  await startFromPrologue(page);
  await waitForClock(page);
  await page.waitForFunction(
    () =>
      typeof (window as unknown as { __fieldStatus?: unknown }).__fieldStatus === 'function' &&
      typeof (window as unknown as { debugObjective?: unknown }).debugObjective === 'function',
    undefined,
    { timeout: 60000 }
  );
  await waitForSiteView(page);
  await dismissDialogs(page);
  // A field station opens at the site by itself (phase 44: no station computer sidebar); older builds needed the click
  const station = page.locator('a[data-asset-type="ground-station"]').first();
  if (await isShown(station)) await station.click();
  await openSiteTab(page);
  await simAdvance(page, 500);
}

/** The full view comes when the 3D scene is ready. Without 3D graphics the painted site with its kit tray stays, and nothing is waited for. */
export async function waitForSiteView(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const status = (window as unknown as { __site3d?: { status(): string } }).__site3d?.status();

      return document.documentElement.classList.contains('field-immersive') || status === 'failed' || typeof WebGL2RenderingContext === 'undefined';
    },
    undefined,
    { timeout: 60_000 }
  );
}

/** The mission opening scene (prologue) waits for its Start button before the sim runs */
export async function startFromPrologue(page: Page, timeoutMs = 30000): Promise<void> {
  const start = page.locator('.scene-modal .scene-start');
  const hooks = () => page.evaluate(() => typeof (window as unknown as { __fieldStatus?: unknown }).__fieldStatus === 'function');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isShown(start)) {
      await start.click();
      await expect(start).toBeHidden();

      return;
    }
    if (await hooks()) {
      return;
    }
    await nextPaint(page);
  }
  throw new Error('No prologue Start button or field status hook');
}

/**
 * Dismiss character dialogs the way a player does: press and hold on the box
 * (1.5 s while voice plays). With AUTO_CLOSE_DIALOGS set this is usually a no-op.
 * Returns the dismissed texts.
 */
export async function dismissDialogs(page: Page): Promise<string[]> {
  const seen: string[] = [];
  for (let k = 0; k < 6; k++) {
    const dlg = page.locator('.dialog-overlay.dialog-visible');
    if (!(await isShown(dlg))) {
      break;
    }
    // innerText() waits (for the whole test timeout) for a node that an auto-closing dialog has just removed: read what is there now
    const text = await dlg.evaluateAll((nodes) => (nodes[0] as HTMLElement | undefined)?.innerText ?? '');
    seen.push(text.replace(/\s+/gu, ' ').trim().slice(0, 200));
    const box = await dlg
      .locator('.dialog-box')
      .boundingBox({ timeout: 1000 })
      .catch(() => null);
    if (!box) {
      // Closed or re-rendered between the visibility check and the measure: look again
      continue;
    }
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await simAdvance(page, 1800);
    await page.mouse.up();
    await simAdvance(page, 400);
  }

  return seen;
}

// ---------------------------------------------------------------------------
// Site tab: views, panels and the close-up
// ---------------------------------------------------------------------------

/** The full-screen field view (`isFieldImmersive`): no kit tray; C, N, R and F take things in the hand */
export async function isFieldView(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.classList.contains('field-immersive'));
}

/** Field view: press a key of the kit, as the hints name it, and wait for the thing to be held */
async function takeByKey(page: Page, key: 'c' | 'n', held: Locator): Promise<void> {
  if (!(await isShown(held))) await page.keyboard.press(key);
  await expect(held, `key ${key.toUpperCase()} takes it in the hand`).toBeVisible();
}

/** Field view: nobody speaks and no window is open, so the keys of the kit work */
async function kitReady(page: Page): Promise<void> {
  await expect(async () => {
    await dismissDialogs(page);
    await expect(page.locator('.dialog-overlay, dialog[open]')).toHaveCount(0, { timeout: 1000 });
  }, 'nobody speaks and no window is open').toPass({ timeout: 15_000 });
}

const heldClipboard = (page: Page): Locator => page.locator('.held-board[data-held="clipboard"]');
const notebookPage = (page: Page): Locator => page.getByRole('dialog', { name: 'Notebook', exact: true });

/** Put down whatever is held (a kit object, the laptop, the watch, the notebook) */
async function putDownHeld(page: Page): Promise<void> {
  if (await isShown(notebookPage(page))) {
    await notebookPage(page).getByRole('button', { name: 'Put away' }).click();
    await expect(notebookPage(page)).toBeHidden();
  }
  if (await isShown(heldClipboard(page))) {
    await heldClipboard(page).getByRole('button', { name: 'Put down' }).click();
    await expect(heldClipboard(page)).toHaveCount(0);
  }
  const focused = page.locator('.immersive-view[open] .immersive-leave');
  if (await focused.isVisible()) await focused.click();
  const book = page.getByRole('dialog', { name: 'Field notebook', exact: true });
  if (await book.isVisible()) await book.getByRole('button', { name: 'Put notebook down', exact: true }).click();
}

/** True when the field HUD replaces the station computer's chrome (no tab bar, no sidebar, no command bar) */
export async function isMinimalHud(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.classList.contains('mc-minimal-hud'));
}

export async function openSiteTab(page: Page): Promise<void> {
  await putDownHeld(page);
  const stage = page.locator('#site-stage');
  // The field HUD has no tab bar: with everything put down the site is on screen
  // (the tab link exists but is hidden under the HUD, so match the stage or a *visible* tab, not the first node)
  await expect(stage.or(page.locator('[data-tab-id="site"]:visible')).first()).toBeVisible({ timeout: 20000 });
  const tab = page.locator('[data-tab-id="site"]');
  if (!(await isMinimalHud(page)) && (await isShown(tab)) && !((await tab.getAttribute('class')) ?? '').includes('active')) {
    await tab.click();
  }
  await expect(stage).toBeAttached();
}

/** The Site panels (Service checks, Workloads, Notebook, Handover...) by summary text */
function panel(page: Page, title: RegExp): Locator {
  if (title.test('Laptop') || title.test('Service checks')) return page.locator('#site-service-panel');
  if (title.test('Notebook')) return page.locator('#site-notebook-panel > .fnb, .fnp');
  // The clipboard sheets are paper, not folds
  if (title.test('Handover')) return page.locator('#site-handover-panel');
  if (title.test('Records and notices')) return page.locator('#site-records-panel');
  // The field documents are sheets, not folds: the laminated diagram and the power planning sheet
  if (title.test('Service paths')) return page.locator('#site-path-panel');
  // MissionRunner, the laptop app for the workloads
  if (title.test('Workloads')) return page.locator('#site-workload-panel');
  if (title.test('Power')) return page.locator('#site-power-panel');
  return page.locator('.site-tab details, .fnb-immersive details').filter({ has: page.locator('summary', { hasText: title }) });
}

/** Field workspaces and where a player finds each one: a kit object on the Site tray (and its page), or the laptop */
const FIELD_SHEETS: { title: string; tabId: string; kit: 'clipboard' | 'documents' | 'notebook' | null }[] = [
  { title: 'Power', tabId: 'field-power', kit: 'documents' },
  { title: 'Service paths', tabId: 'field-path', kit: 'documents' },
  { title: 'Handover', tabId: 'field-handover', kit: 'clipboard' },
  { title: 'Records and notices', tabId: 'field-records', kit: 'clipboard' },
  { title: 'Notebook', tabId: 'field-notebook', kit: 'notebook' },
  { title: 'Laptop', tabId: 'field-service', kit: null },
  { title: 'Workloads', tabId: 'field-workload', kit: null },
];

/**
 * Field HUD (phase 44): pick the kit object up from the Site tray and turn to the page, or sit at the laptop
 * (the laptop close-up's "Use laptop") and launch MissionRunner for the workloads.
 */
async function openFieldSheet(page: Page, title: RegExp): Promise<boolean> {
  const sheet = FIELD_SHEETS.find((item) => title.test(item.title));
  if (!sheet) return false;
  await closeCloseup(page);
  if (sheet.kit === null) {
    await openPart(page, 'laptop');
    await page.locator('#part-closeup-modal [data-open-laptop]').click();
    await expect(page.getByRole('dialog', { name: 'Laptop', exact: true })).toBeVisible();
    if (sheet.tabId === 'field-workload') {
      await page
        .getByRole('navigation', { name: 'Laptop applications' })
        .getByRole('button', { name: /^MissionRunner$/u })
        .first()
        .click();
    }

    return true;
  }
  await openSiteTab(page);
  if (await isFieldView(page)) {
    // A spoken line may cover the hint; the keys work all the same
    if (sheet.kit === 'notebook') await takeByKey(page, 'n', notebookPage(page));
    else if (sheet.kit === 'clipboard') {
      await takeByKey(page, 'c', heldClipboard(page));
      const tab = heldClipboard(page).locator(`.held-tabs [data-field-object="${sheet.tabId}"]`);
      await tab.click();
      await expect(tab).toHaveAttribute('aria-pressed', 'true');
    } else {
      await kitReady(page);
      await page.keyboard.down('Tab');
      await page.locator('.fv-kit [data-does="documents"]').click();
      await page.keyboard.up('Tab');
      const paper = page.locator('.fv-papers button', { hasText: sheet.title === 'Power' ? 'Power plan' : 'Wiring diagram' });
      if (await isShown(paper)) await paper.click();
    }

    return true;
  }
  const item = page.locator(`[data-field-kit="${sheet.kit}"]`);
  // The tray button only opens something once the site tab has synced the page it opens (data-field-*): a click
  // before that is swallowed, so wait until the object offers a page, not just until it is attached
  await expect
    .poll(
      async () =>
        item.evaluate((n) => 'fieldObject' in (n as HTMLElement).dataset || 'fieldClipboard' in (n as HTMLElement).dataset || 'fieldMission' in (n as HTMLElement).dataset),
      {
        message: `${sheet.kit} on the kit tray offers a page`,
      }
    )
    .toBe(true);
  await activate(page, item, `${sheet.kit} on the kit tray`);
  if (sheet.kit === 'notebook') return true;
  const leaf = page
    .locator(`.field-kit-sheets [data-field-object="${sheet.tabId}"], .cbk-tabs [data-field-object="${sheet.tabId}"], .docs-tabs [data-field-object="${sheet.tabId}"]`)
    .first();
  // The object opens asynchronously: wait for it to be held (fullscreen) before counting its page tabs
  await expect(page.locator('.immersive-view[open]').first(), `${sheet.kit} is held`).toBeAttached();
  if ((await leaf.count()) > 0 && (await leaf.getAttribute('aria-pressed')) !== 'true') {
    await leaf.click();
  }

  return true;
}

/** Open a field workspace (the kit tray or laptop with the field HUD, else the main tab bar); closing returns to Site. */
export async function setPanelOpen(page: Page, title: RegExp, open: boolean): Promise<Locator> {
  if (await isFieldView(page)) await putDownHeld(page);
  const focused = page.locator('.immersive-view[open] .immersive-leave');
  if (await focused.isVisible()) await focused.click();
  const book = page.getByRole('dialog', { name: 'Field notebook', exact: true });
  if (await book.isVisible()) {
    if (open && title.test('Notebook')) return panel(page, title).first();
    await book.getByRole('button', { name: 'Put notebook down', exact: true }).click();
  }
  if (await isMinimalHud(page)) {
    if (open && (await openFieldSheet(page, title))) {
      const fieldPanel = panel(page, title).first();
      await expect(fieldPanel).toBeAttached();
      return fieldPanel;
    }
    if (!open) {
      await openSiteTab(page);
      return panel(page, title).first();
    }
  }
  const workspaces = page.locator('#tab-bar');
  const topTab = workspaces.locator('[data-tab-id^="field-"]').filter({ hasText: title });
  if (await topTab.count()) {
    await activate(page, open ? topTab : workspaces.locator('[data-tab-id="site"]'), 'Field workspace');
    const fieldPanel = panel(page, title).first();
    await expect(fieldPanel).toBeAttached();
    return fieldPanel;
  }
  const d = panel(page, title).first();
  await expect(d).toBeAttached();
  const isOpen = await d.evaluate((n) => (n as HTMLDetailsElement).open ?? true);
  if (isOpen !== open && (await d.locator('summary').count()) > 0) {
    await d.locator('summary').first().click();
  }

  return d;
}

/**
 * Make the scene image usable. With every panel open the stage box is squeezed
 * to zero height and the panels sit over the hotspots, so a player has to
 * collapse the panels first. Noted once per run.
 */
export async function revealSiteStage(page: Page): Promise<void> {
  await openSiteTab(page);
  const box = page.locator('.site-stage-box');
  const h = await box.evaluate((n) => n.getBoundingClientRect().height);
  if (h >= 150) {
    return;
  }
  if (!test.info().annotations.some((a) => a.description?.startsWith('Site stage'))) {
    note(`Site stage is ${Math.round(h)} px tall with the panels open; the scene is unusable until the panels are collapsed`);
  }
  const open = page.locator('.site-tab details[open] > summary');
  while ((await open.count()) > 0) {
    await open.first().click();
  }
  await expect.poll(async () => box.evaluate((n) => n.getBoundingClientRect().height)).toBeGreaterThan(150);
}

/** True on the forward (Rautala) site: its scene hotspots are `site-fwd-*` and there is no tent */
export async function isForwardSite(page: Page): Promise<boolean> {
  return (await page.locator('#site-stage [data-hotspot^="site-fwd-"]').count()) > 0;
}

/** Tent controls in the header */
const LOCATION_TEXT = '#tent-location-text';
const VIEW_TOGGLE = '#tent-toggle';
const TRIPS = '#tent-trips';

async function currentView(page: Page): Promise<'inside' | 'outside'> {
  const text = (await page.locator(LOCATION_TEXT).first().innerText()).trim().toLowerCase();

  return text === 'outside' ? 'outside' : 'inside';
}

/** Walk out of the tent (costs one trip at the camp) or back in, with the door button */
export async function goToView(page: Page, view: 'inside' | 'outside'): Promise<void> {
  await openSiteTab(page);
  if (await isForwardSite(page)) {
    return; // forward site: one scene, no tent control, no trips
  }
  if ((await currentView(page)) === view) {
    return;
  }
  if (await isMinimalHud(page)) {
    // Field HUD: the tent flap in the scene; stepping out asks first in the tent caption
    await revealSiteStage(page);
    const flap = page.locator(`#site-stage [data-action="${view === 'outside' ? 'go-outside' : 'go-inside'}"]`).first();
    const hit = flap.locator('.pp-hit, .pp-hit-path').first();
    const confirm = page.locator('#tent-confirm');
    // A character dialog can open just as the flap is pressed and take the click: put it down and press again
    await expect(async () => {
      if ((await currentView(page)) === view) return;
      await dismissDialogs(page);
      await activate(page, (await hit.count()) > 0 ? hit : flap, 'tent flap');
      if (view === 'outside') {
        await expect(confirm).toBeVisible({ timeout: 2000 });
        await confirm.click({ timeout: 2000 });
      }
      await expect.poll(() => currentView(page), { message: `now ${view}`, timeout: 2000 }).toBe(view);
    }).toPass({ timeout: 20000 });

    return;
  }
  const toggles = page.locator(VIEW_TOGGLE);
  let clicked = false;
  for (let i = 0; i < (await toggles.count()); i++) {
    if (await isShown(toggles.nth(i))) {
      await toggles.nth(i).click();
      clicked = true;
      // Stepping out asks first (it spends a rationed trip)
      const confirm = page.locator('#tent-confirm');
      if (view === 'outside' && (await isShown(confirm))) {
        await confirm.click();
      }
      break;
    }
  }
  expect(clicked, 'a visible tent toggle (Step outside / Go back in)').toBe(true);
  await expect.poll(() => currentView(page), { message: `now ${view}` }).toBe(view);
}

export const goOutside = (page: Page) => goToView(page, 'outside');
export const goInside = (page: Page) => goToView(page, 'inside');

/** Camp trip counter "used/limit" */
export async function readTrips(page: Page): Promise<{ used: number; limit: number }> {
  const [used, limit] = (await page.locator(TRIPS).first().innerText()).split('/').map((s) => parseInt(s, 10));

  return { used, limit };
}

const closeup = (page: Page) => page.locator('#part-closeup-modal');

/**
 * The power sheet's "Go to <part>": puts the sheet down and walks to the part's close-up. A part on the other
 * side of the tent flap asks the same trip question the flap asks (outside costs a rationed trip), so the
 * player confirms it.
 */
export async function goToPartFromSheet(page: Page, sheet: Locator, partId: string): Promise<void> {
  await sheet.locator(`[data-power-visit="${partId}"]`).click();
  const confirm = page.locator('#tent-confirm');
  await expect.poll(async () => (await closeup(page).isVisible()) || (await confirm.isVisible())).toBe(true);
  if (await confirm.isVisible()) await confirm.click();
}

export async function closeCloseup(page: Page): Promise<void> {
  // The close-up is a held object with no title bar: the player puts it down with the "Step back" control
  const stepBack = page.locator('.immersive-view:has(#part-closeup-modal) .immersive-leave');
  if (await isShown(stepBack)) {
    await stepBack.click();
  }
}

/**
 * Open the close-up for a plant id and select its interaction point. Moves
 * inside or outside first when the hotspot is on the other side of the tent.
 */
export async function openPart(page: Page, partId: string): Promise<Locator> {
  const forward = await isForwardSite(page);
  const loc = forward ? { view: 'outside' as const, ...FORWARD_PART_LOCATIONS[partId] } : CAMP_PART_LOCATIONS[partId];
  if (!loc || !loc.hotspot) {
    throw new Error(`No Site location for '${partId}'; add it to ${forward ? 'FORWARD_PART_LOCATIONS' : 'CAMP_PART_LOCATIONS'} in e2e/utils/frontline-helpers.ts`);
  }
  await closeCloseup(page);
  // A character dialog that fires after the previous close-up covers the hotspot; a player dismisses it first
  const dismissed = await dismissDialogs(page);
  if (dismissed.length > 0) {
    note(`dismissed dialog before opening ${partId}: ${dismissed[0].slice(0, 80)}`);
  }
  await goToView(page, loc.view);
  await revealSiteStage(page);
  await nextPaint(page);
  const spot = page.locator(`#site-stage [data-hotspot="${loc.hotspot}"]`);
  const hit = spot.locator('.pp-hit, .pp-hit-path').first();
  await activate(page, (await hit.count()) > 0 ? hit : spot, `hotspot ${loc.hotspot}`);
  if (
    !(await closeup(page)
      .isVisible()
      .catch(() => false))
  ) {
    // The first click did not open a close-up (seen on the forward scene right after a panel collapsed). A player would click again.
    await simAdvance(page, 1500);
    if (
      !(await closeup(page)
        .isVisible()
        .catch(() => false))
    ) {
      note(`hotspot ${loc.hotspot}: first click opened no close-up, clicked again`);
      await activate(page, (await hit.count()) > 0 ? hit : spot, `hotspot ${loc.hotspot} (retry)`);
    }
  }
  await expect(closeup(page)).toBeVisible();
  const point = closeup(page).locator(`[data-target="${loc.target}"]`).first();
  await expect(point, `close-up from ${loc.hotspot} offers point ${loc.target}`).toBeAttached();
  await activate(page, point, `close-up point ${loc.target}`);
  await expect(point).toHaveClass(/pp-selected/u);

  return closeup(page);
}

/**
 * Run one verb on a plant id from its close-up (plant.inspect, plant.wiggle,
 * plant.feel ...). Returns the "Latest result" text. Closes the close-up and
 * returns to the Site tab (inspecting the laptop switches to the SkyLink tab).
 */
export async function plantVerb(page: Page, verb: PlantVerb, partId: string): Promise<string> {
  const modal = await openPart(page, partId);
  const btn = modal.locator(`#pcu-faceplate [data-fp-control][data-verb="${verb}"]`);
  await expect(btn, `${verb} offered for ${partId}`).toBeVisible();
  const before = await modal.innerText();
  await btn.click();
  await expect.poll(async () => (await modal.innerText()) !== before, { message: `${verb} on ${partId} produced a result` }).toBe(true);
  const text = (await modal.innerText()).replace(/\s+/gu, ' ');
  const result = text.match(/LATEST RESULT(.*?)(HISTORY|$)/iu)?.[1]?.trim() ?? '';
  await closeCloseup(page);
  await openSiteTab(page);

  return result;
}

/** svc.plant.inspect(id) */
export const plantInspect = (page: Page, partId: string) => plantVerb(page, 'inspect', partId);

/** Measure with a tool from the close-up (multimeter, cable tester) */
export async function plantMeasure(page: Page, tool: string, partId: string): Promise<string> {
  const modal = await openPart(page, partId);
  const btn = modal.locator(`#pcu-faceplate [data-fp-control][data-measure="${tool}"]`);
  await expect(btn, `${tool} offered for ${partId}`).toBeVisible();
  const before = await modal.innerText();
  await btn.click();
  await expect.poll(async () => (await modal.innerText()) !== before).toBe(true);
  const text = (await modal.innerText()).replace(/\s+/gu, ' ');
  await closeCloseup(page);
  await openSiteTab(page);

  return text.match(/LATEST RESULT(.*?)(HISTORY|$)/iu)?.[1]?.trim() ?? '';
}

// ---------------------------------------------------------------------------
// Service checks, workloads, records
// ---------------------------------------------------------------------------

/**
 * services.takeSample(serviceId, layer, via): take a reading the way a player would. Device lights are read off
 * the router or modem faceplate (look at the lens); the other methods use the laptop or the radio, so it goes inside.
 * Returns the reading shown in the row.
 */
export async function servicesTakeSample(
  page: Page,
  serviceId: string,
  layer: ServiceLayer,
  via: SampleVia,
  metric?: 'rttMs' | 'jitterMs' | 'downMbps' | 'upMbps' | 'lossPct',
  capture?: string
): Promise<string> {
  await closeCloseup(page);
  await goInside(page);
  if (via === 'pilot-report' || via === 'endpoint-report') {
    return radioTakeSample(page, serviceId, layer, via, capture);
  }
  if (via === 'device-indicator') {
    await openPart(page, /skylink/u.test(serviceId) ? 'skylink-router' : 'vsat-modem');
  } else {
    return laptopTakeSample(page, serviceId, layer, via, metric, capture);
  }
  // The light is read off the faceplate: look at the lens for this layer, then read its legend and stamp
  const lens = page.locator(`.immersive-view [data-fp-led][data-svc-service="${serviceId}"][data-svc-layer="${layer}"]`).first();
  await expect(lens, `faceplate light ${serviceId}/${layer}`).toBeVisible();
  const before = await readLastSampleId(page, serviceId);
  await lens.click();
  await expect.poll(() => readLastSampleId(page, serviceId), { message: `a new device-indicator sample for ${serviceId}/${layer}` }).not.toBe(before);
  const reading = ((await lens.getAttribute('data-led-value')) ?? '').trim();
  if (capture) await page.screenshot({ path: test.info().outputPath(capture) });
  await openSiteTab(page);

  return reading;
}

/**
 * Radio readings, taken the way a player would: pick the radio up (R, or off the kit tray), turn the channel knob (a real mouse click) to
 * the party (the pilot for pilot reports, the remote operator for endpoint reports), step the question keys to
 * the service and layer, press PTT and read the answer off the call-log pad. Returns the logged reading.
 */
async function radioTakeSample(page: Page, serviceId: string, layer: ServiceLayer, via: 'pilot-report' | 'endpoint-report', capture?: string): Promise<string> {
  await openSiteTab(page);
  if (await isFieldView(page)) {
    await kitReady(page);
    await page.keyboard.press('r');
    // With a question waiting, R takes that call; the way to the channels is on the same radio
    await page.locator('.radio-panel .radio-channels').click();
  } else await page.locator('[data-field-kit="radio"]').click();
  const radio = page.locator('.immersive-view [data-radio-device]');
  await expect(radio, 'the field radio is in hand').toBeVisible();
  const lcd = radio.locator('[data-radio-lcd]');
  const knob = radio.locator('[data-radio-knob="channel"]');
  const channel = via === 'pilot-report' ? 'pilot' : 'operator';
  // The knob has end stops (no wrap), so press the half that moves toward the target: pilot, operator, then the endpoints
  const rank = (id: string | null) => (id === 'pilot' ? 0 : id === 'operator' ? 1 : 2);
  for (let i = 0; i < 12; i++) {
    const current = await lcd.getAttribute('data-radio-channel');
    if (current === channel) break;
    const box = await knob.boundingBox();
    expect(box, 'the channel knob is on screen').not.toBeNull();
    const toward = rank(channel) > rank(current) ? 0.8 : 0.2;
    // A real mouse press on the half of the knob cap that turns it toward the party (no focus or key shortcut)
    await page.mouse.click(box!.x + box!.width * toward, box!.y + box!.height / 2);
  }
  await expect(lcd, `radio on the ${channel} channel`).toHaveAttribute('data-radio-channel', channel);
  const question = `${serviceId}|${layer}|`;
  for (let i = 0; i < 24 && (await lcd.getAttribute('data-radio-question')) !== question; i++) {
    await radio.locator('[data-radio-ask="next"]').click();
  }
  await expect(lcd, `radio question ${question}`).toHaveAttribute('data-radio-question', question);
  const before = await readLastSampleId(page, serviceId);
  await radio.locator('[data-radio-ptt]').click();
  await expect.poll(() => readLastSampleId(page, serviceId), { message: `${via} reading of ${serviceId}/${layer}` }).not.toBe(before);
  const sampleId = await readLastSampleId(page, serviceId);
  const reading = (await radio.locator(`[data-radio-entry="${sampleId}"] [data-radio-reading]`).innerText()).trim();
  if (capture) await page.screenshot({ path: test.info().outputPath(capture) });
  await openSiteTab(page);

  return reading;
}

export async function checkLaptopNetwork(page: Page, commission = false): Promise<void> {
  await closeCloseup(page);
  await goInside(page);
  await launchLaptopApp(page, /^NetProbe$/u);
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await expect(page.locator('.np-host[aria-pressed="true"]')).toHaveText('Network');
  const network = page.locator('.np-network');
  await expect(network).toContainText('Network name SkyLink');
  if (commission) {
    await page.screenshot({ path: test.info().outputPath('01-old-network.jpg'), quality: 75 });
    await network.getByRole('button', { name: 'Join EuroSat' }).click();
    await expect(network).toContainText('Network name EuroSat');
    await page.screenshot({ path: test.info().outputPath('02-new-network.jpg'), quality: 75 });
  }
  await expect(network).toContainText('Router answers Yes');
  await openSiteTab(page);
  if (commission) {
    await setPanelOpen(page, /Notebook/u, true);
    const guide = notebookPage(page).locator('[data-network-guide]');
    await guide.locator('summary').click();
    await expect(guide.locator('li')).toHaveCount(7);
    await expect(guide.locator('li').last()).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('03-network-guide.jpg'), quality: 75 });
    await guide.locator('summary').click();
    await openSiteTab(page);
  }
}

/** Sit at the laptop and launch an app from its taskbar */
export async function launchLaptopApp(page: Page, name: RegExp): Promise<void> {
  await setPanelOpen(page, /Laptop/u, true);
  const pins = page.getByRole('navigation', { name: 'Laptop applications' });
  await pins.getByRole('button', { name }).first().click();
}

/**
 * Laptop readings, taken the way a player would: NetProbe commands for local-probe, the browser's
 * provider portal pages, and the terminal's own app (its status screen, or a speed test for link figures).
 * Returns the text the app showed for the reading.
 */
async function laptopTakeSample(page: Page, serviceId: string, layer: ServiceLayer, via: SampleVia, metric?: string, capture?: string): Promise<string> {
  const before = await readLastSampleId(page, serviceId);
  let shown = '';
  if (via === 'local-probe') {
    await launchLaptopApp(page, /^NetProbe$/u);
    await page.locator(`[data-np-host="${serviceId}"][data-np-layer="${layer}"]`).click();
    const want = metric ?? 'status';
    await page.locator(`.np-cmd[data-np-metrics~="${want}"]`).first().click();
    await expect(page.locator('.np-running')).toHaveCount(0);
    shown = (await page.locator('[data-np="console"] .np-block').last().innerText()).trim();
  } else if (via === 'provider-portal') {
    await launchLaptopApp(page, /^Browser$/u);
    await page.locator(`.pt-bookmark[data-pt-open="${serviceId}"]`).click();
    if (layer === 'provider') {
      await expect(page.locator('.pt-site-nav [data-pt-page="provider"]')).toBeVisible();
      await page.locator(`.pt-site-nav [data-pt-open="${serviceId}"][data-pt-page="provider"]`).click();
    }
    await expect(page.locator(`.pt-body[data-pt-layer="${layer}"] [data-pt="meta"]`)).toHaveText(/Page loaded/u);
    shown = (await page.locator('[data-pt="head"]').innerText()).trim();
  } else if (via === 'terminal-app') {
    const skylink = !/eurosat/iu.test(serviceId);
    await launchLaptopApp(page, skylink ? /SkyLink/iu : /EuroSat|modem|VSAT/iu);
    const screenAttr = skylink ? 'data-screen' : 'data-eurosat-screen';
    if (metric) {
      await page.locator(`[${screenAttr}="speed-test"]`).click();
      const start = page.locator(skylink ? '#speed-start' : '#eurosat-speed-start');
      await start.click();
      await advanceUntil(page, () => start.isEnabled(), { maxMs: 60000, message: `${serviceId} speed test finishes` });
      await expect(start).toBeEnabled();
    } else {
      await page.locator(`[${screenAttr}="${skylink ? 'home' : 'status'}"]`).click();
    }
    shown = (
      await page
        .locator(skylink ? '.skylink-app .skylink-main' : '#eurosat-screen')
        .first()
        .innerText()
    ).trim();
  } else {
    throw new Error(`No laptop app reads '${via}'`);
  }
  // One Home/Status view reads both registration and account, so a second layer asked for right after the
  // first is already read (and current) when the screen opens; a status read then needs no new sample id.
  const sharedHomeRead = via === 'terminal-app' && !metric;
  await expect
    .poll(async () => (await readLastSampleId(page, serviceId)) !== before || (sharedHomeRead && (await layerFreshness(page, serviceId, layer)) === 'current'), {
      message: `${via} reading of ${serviceId}/${layer}${metric ? `/${metric}` : ''}`,
    })
    .toBe(true);
  if (capture) await page.screenshot({ path: test.info().outputPath(capture) });
  await openSiteTab(page);

  return shown.replace(/\s+/gu, ' ');
}

/** Freshness of a service layer's newest reading (null before any) */
async function layerFreshness(page: Page, serviceId: string, layer: ServiceLayer): Promise<string | null> {
  return page.evaluate(
    ([id, l]) =>
      (window as unknown as { __fieldStatus: () => { services: Record<string, { layer: string; freshness: string | null }[]> } })
        .__fieldStatus()
        .services[id]?.find((x) => x.layer === l)?.freshness ?? null,
    [serviceId, layer] as const
  );
}

/** The id of a service's newest reading (null before any) */
async function readLastSampleId(page: Page, serviceId: string): Promise<string | null> {
  return page.evaluate(
    (id) => (window as unknown as { __fieldStatus: () => { lastSampleIds?: Record<string, string | null> } }).__fieldStatus().lastSampleIds?.[id] ?? null,
    serviceId
  );
}

/** Pick an application in MissionRunner's list (its toolbar then acts on it) */
async function selectMissionApp(d: Locator, cardId: string): Promise<void> {
  const row = d.locator(`button[data-wl-card="${cardId}"]`);
  await expect(row, `MissionRunner application ${cardId}`).toBeVisible();
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
}

/** workloads.start(cardId, serviceId): returns the new run id */
export async function workloadsStart(page: Page, cardId: string, serviceId: string, priority?: string): Promise<string> {
  await closeCloseup(page);
  await goInside(page);
  const before = new Set((await readFieldStatus(page)).workloads.map((w) => w.id));
  const d = await setPanelOpen(page, /Workloads|MissionRunner/u, true);
  await selectMissionApp(d, cardId);
  await d.locator('select[data-wl-service]').selectOption(serviceId);
  if (priority) {
    await d.locator('select[data-wl-priority]').selectOption(priority);
  }
  await d.locator('button[data-wl-act="start"]').click();
  let runId = '';
  await expect
    .poll(
      async () => {
        runId = (await readFieldStatus(page)).workloads.find((w) => !before.has(w.id))?.id ?? '';

        return runId;
      },
      { message: `a ${cardId} run starts on ${serviceId}` }
    )
    .not.toBe('');

  return runId;
}

/** workloads.waitForRun(runId): "Hold for result", then wait until the run leaves 'running'. Returns its status. */
export async function workloadsWaitForRun(page: Page, runId: string, timeoutMs = 90000): Promise<string> {
  const d = await setPanelOpen(page, /Workloads|MissionRunner/u, true);
  const hold = d.locator(`[data-wl-run="${runId}"] button[data-wl-act="hold"]`);
  if (await isShown(hold)) {
    await hold.click();
  }
  let status = 'running';
  await advanceUntil(
    page,
    async () => {
      status = (await readFieldStatus(page)).workloads.find((w) => w.id === runId)?.status ?? 'missing';
      return !/^(running|queued|pending|held|missing)$/u.test(status);
    },
    { maxMs: timeoutMs, stepMs: 1000, message: 'workload ' + runId + ' finishes' }
  );
  await setPanelOpen(page, /Workloads|MissionRunner/u, false);

  return status;
}

/** Fill one form field from the player's latest reading ("Use my latest reading") */
export const LATEST = Symbol('latest reading');
/** For a run field: pick the newest run listed as supported */
export const LATEST_SUPPORTED_RUN = Symbol('latest supported run');

/** A pick or number can also carry notebook entries that back it (`value` plus `cites`) */
export type RecordField = { value: string | number | typeof LATEST | typeof LATEST_SUPPORTED_RUN; cites?: number | string[] } | { cites: number | string[] };

/**
 * records.submit(formId, input): choose the form in the Handover panel, fill
 * each field the way the input names it, press Check, then Submit. Throws with
 * the panel's per-field notes when the form refuses.
 */
export async function recordsSubmit(page: Page, formId: string, input: Record<string, RecordField>): Promise<string> {
  await closeCloseup(page);
  await goInside(page);
  const d = await setPanelOpen(page, /Handover/u, true);
  // The form picker only exists when the scenario has more than one form
  const picker = d.locator(`input[type="radio"][data-hf-form][value="${formId}"]`);
  if ((await picker.count()) > 0) {
    await picker.check();
  }
  for (const [key, f] of Object.entries(input)) {
    if ('cites' in f) {
      // A pick's backing entries sit in a collapsed details block: open it as a player would
      const backing = d.locator(`[data-hf-row="${key}"] details.fhf-backing`);
      if ((await backing.count()) > 0 && !(await backing.first().evaluate((n) => (n as HTMLDetailsElement).open))) {
        await backing.first().locator(':scope > summary').click();
      }
      // Older entries per source sit behind "Show older": open it as a player would before citing one
      const older = d.locator(`details.fhf-older[data-hf-older="${key}"]`);
      if ((await older.count()) > 0 && !(await older.first().evaluate((n) => (n as HTMLDetailsElement).open))) {
        await older.first().locator('summary').click();
      }
      const boxes = d.locator(`input[data-hf-key="${key}"][data-hf-cite]`);
      if (typeof f.cites === 'number') {
        // A field only lists eligible entries. Wait for the form to have
        // processed the notebook, even when the last entry is ineligible.
        const { evidenceCount } = await readFieldStatus(page);
        const body = d.locator('[data-fhf="body"]');
        await advanceUntil(page, async () => (await body.getAttribute('data-notebook-size')) === String(evidenceCount), {
          maxMs: 3500,
          stepMs: 250,
          message: 'form ' + formId + ' reflects the notebook',
        });
        await expect(body).toHaveAttribute('data-notebook-size', String(evidenceCount));
      }
      // The newest entry can arrive after the first look: open "Show older" again so its older entries have boxes
      const olderLate = d.locator(`details.fhf-older[data-hf-older="${key}"]`);
      if ((await olderLate.count()) > 0 && !(await olderLate.first().evaluate((n) => (n as HTMLDetailsElement).open))) {
        await olderLate.first().locator('summary').click();
      }
      const ids = typeof f.cites === 'number' ? (await boxes.evaluateAll((els) => els.map((e) => e.getAttribute('data-hf-cite') ?? ''))).slice(0, f.cites) : f.cites;
      // A player can untick: drop leftovers from an earlier refused attempt so each filing is exactly what the input names
      const checked = await boxes.evaluateAll((els) => els.filter((e) => (e as HTMLInputElement).checked).map((e) => e.getAttribute('data-hf-cite') ?? ''));
      for (const id of checked.filter((c) => !ids.includes(c))) {
        const stale = d.locator(`input[data-hf-key="${key}"][data-hf-cite="${id}"]`);
        await activate(page, stale, `form ${formId} untick ${id}`, 'Space');
        await expect(stale).not.toBeChecked();
      }
      for (const id of ids) {
        const box = d.locator(`input[data-hf-key="${key}"][data-hf-cite="${id}"]`);
        if (!(await box.isChecked())) {
          // The panel redraws on its own tick and can swallow a click: press again until it sticks
          for (let attempt = 0; attempt < 3 && !(await box.isChecked()); attempt++) {
            await activate(page, box, `form ${formId} cite ${id}`, 'Space');
            await simAdvance(page, 150);
          }
          await expect(box).toBeChecked();
        }
      }
      if (!('value' in f)) continue;
    }
    const field = d.locator(`[data-hf-field="${key}"]`).first();
    await expect(field, `form ${formId} has field ${key}`).toBeAttached();
    const tag = await field.evaluate((n) => ((n as HTMLInputElement).type === 'radio' ? 'RADIO' : n.tagName));
    if (f.value === LATEST) {
      // The panel redraws on its own tick and can swallow the click: press again until the field holds a value
      for (let attempt = 0; attempt < 3; attempt++) {
        await activate(page, d.locator(`button[data-hf-fill="${key}"]`), `form ${formId} fill ${key}`);
        await simAdvance(page, 200);
        const filled = await d
          .locator(`[data-hf-field="${key}"]`)
          .first()
          .evaluate((n) => ((n as HTMLInputElement).value ?? '') !== '')
          .catch(() => false);
        if (filled) break;
      }
    } else if (f.value === LATEST_SUPPORTED_RUN) {
      const readOpts = () =>
        d
          .locator(`input[type="radio"][data-hf-field="${key}"]`)
          .evaluateAll((os) => os.map((o) => ({ v: (o as HTMLInputElement).value, t: o.nextElementSibling?.textContent ?? '' })));
      // The panel redraws on its own tick, so a run that just finished can still read 'running' for a moment
      await expect
        .poll(async () => (await readOpts()).some((o) => /supported/u.test(o.t) && o.v), { timeout: 8000 })
        .toBe(true)
        .catch(() => undefined);
      const opts = await readOpts();
      const pick = [...opts].reverse().find((o) => /supported/u.test(o.t) && o.v);
      expect(pick, `form ${formId} field ${key} lists a supported run; options: ${JSON.stringify(opts)}`).toBeTruthy();
      await d.locator(`input[type="radio"][data-hf-field="${key}"][value="${pick!.v}"]`).check();
    } else if (tag === 'RADIO') {
      await d.locator(`input[type="radio"][data-hf-field="${key}"][value="${String(f.value)}"]`).check();
    } else {
      await field.fill(String(f.value));
    }
  }
  const msg = d.locator('.fhf-msg, [data-fhf="msg"]').first();
  await activate(page, d.locator('button[data-hf-act="check"]'), `form ${formId} Check`);
  // The verdict line is redrawn on the panel's own tick, so give it a moment before reading
  await expect
    .poll(async () => /Everything checks out|Not ready yet/u.test(await d.innerText()), { timeout: 8000 })
    .toBe(true)
    .catch(() => undefined);
  const checkText = (await d.innerText()).replace(/\s+/gu, ' ');
  if (!/Everything checks out/u.test(checkText)) {
    await simAdvance(page, 500);
    const bad = await d
      .locator('[data-hf-note]')
      .evaluateAll((ns) => ns.map((n) => `${n.getAttribute('data-hf-note')}: ${(n.textContent ?? '').trim()}`).filter((t) => !/: OK/u.test(t)));
    await setPanelOpen(page, /Handover/u, false);
    throw new Error(`form ${formId} refused on Check: ${bad.join(' | ').slice(0, 500) || checkText.slice(-400)}`);
  }
  await activate(page, d.locator('button[data-hf-act="submit"]'), `form ${formId} Submit`);
  // A Submit click is occasionally dropped when the panel redraws under it (seen S9/S12); press once more and note it
  const submitted = await expect(d)
    .toContainText(/Submitted at/u, { timeout: 2500 })
    .then(
      () => true,
      () => false
    );
  if (!submitted) {
    test.info().annotations.push({ type: 'qa-note', description: `form ${formId}: first Submit click had no effect; pressed again` });
    await activate(page, d.locator('button[data-hf-act="submit"]'), `form ${formId} Submit (retry)`);
  }
  await expect(d, `form ${formId} submitted`).toContainText(/Submitted at/u);
  const out = (await ((await msg.count()) > 0 ? msg.innerText() : d.innerText())).replace(/\s+/gu, ' ').slice(0, 200);
  await setPanelOpen(page, /Handover/u, false);

  return out;
}

// ---------------------------------------------------------------------------
// Quizzes, decisions, objectives, mission end
// ---------------------------------------------------------------------------

/**
 * Answer the pending status-check quiz by option text. A player reaches it
 * through the pending-quiz indicator or the checklist "?" button.
 */
export async function answerStatusCheck(page: Page, answerText: string, timeoutMs = 15000): Promise<void> {
  if (await isFieldView(page)) return answerRadioCall(page, answerText, timeoutMs);
  const quiz = page.locator('#quiz-modal');
  let elapsed = 0;
  while (!(await isShown(quiz))) {
    const openBtn = page.locator('.pending-quiz-indicator.show .pending-quiz-indicator__open-btn');
    const qBtn = page.locator('.objectives-checklist .objective-item.active .condition-quiz-btn');
    if (await isShown(openBtn)) {
      await openBtn.click();
    } else if (await isShown(qBtn)) {
      await qBtn.first().click();
    }
    if (!(await isShown(quiz)) && elapsed >= timeoutMs) {
      const ui = await page.evaluate(() => ({
        indicator: !!document.querySelector('.pending-quiz-indicator'),
        checklistSection: (document.querySelector('#mission-icons-section') as HTMLElement | null)?.style.display ?? 'missing',
      }));
      const msg =
        `UI GAP: no way to open the status-check quiz. pending-quiz indicator ${ui.indicator ? 'exists but not shown' : 'never created'}; ` +
        `checklist section display=${ui.checklistSection}. The sidebar hides the mission section and skips the indicator when the scenario has no missionBriefUrl (asset-tree-sidebar.ts initMissionSection_).`;
      if (PROBE_MODE) {
        expect.soft(false, msg).toBe(true);

        return;
      }
      throw new Error(msg);
    }
    if (!(await isShown(quiz))) {
      await simAdvance(page, 250);
      elapsed += 250;
    }
  }
  const option = quiz.locator('.quiz-option-btn', { hasText: answerText });
  await expect(option, `quiz offers "${answerText.slice(0, 60)}"`).toBeVisible();
  await option.click();
  const cont = page.locator('#quiz-continue-btn');
  await expect(cont).toBeVisible();
  await cont.click();
  await simAdvance(page, 100);
  await dismissDialogs(page);
}

/** Field view: somebody calls by radio. F takes the call, a click gives the reply. */
async function answerRadioCall(page: Page, answerText: string, timeoutMs: number): Promise<void> {
  await closeCloseup(page);
  await putDownHeld(page);
  const notice = page.locator('.radio-notice');
  await advanceUntil(
    page,
    async () => {
      await dismissDialogs(page);
      return isShown(notice);
    },
    { maxMs: Math.max(timeoutMs, 60000), message: 'somebody calls by radio' }
  );
  await page.keyboard.press('f');
  const reply = page.locator('.radio-reply', { hasText: answerText });
  await expect(reply, `the call offers "${answerText.slice(0, 60)}"`).toBeVisible();
  await reply.click();
  await page.locator('.radio-continue').click();
  await expect(page.locator('.radio-panel')).toBeHidden();
  await dismissDialogs(page);
}

/** Pick a decision option by text and confirm it */
export async function answerDecision(page: Page, optionText: string): Promise<void> {
  const modal = page.locator('#decision-modal');
  if (!(await isShown(modal))) {
    const openBtn = page.locator('.pending-quiz-indicator.show .pending-quiz-indicator__open-btn');
    await advanceUntil(page, () => isShown(openBtn), { maxMs: 15000, message: 'pending decision' });
    await expect(openBtn, 'a pending decision can be opened').toBeVisible();
    await openBtn.click();
  }
  await expect(modal).toBeVisible();
  await modal.getByText(optionText, { exact: false }).first().click();
  const confirm = modal.locator('button', { hasText: /Confirm|Submit|Continue/u }).first();
  if (await isShown(confirm)) {
    await confirm.click();
  }
  await dismissDialogs(page);
}

/**
 * Wait for the objective engine to mark the objective complete. On timeout the
 * error lists the conditions still unmet. In probe mode the failure is soft so
 * the rest of the scenario still exercises its helpers.
 */
export async function waitForObjective(page: Page, objectiveId: string, timeoutMs = 20000): Promise<boolean> {
  let last: ObjectiveDebug | null = null;
  for (let elapsed = 0; elapsed <= timeoutMs; elapsed += 250) {
    last = await readObjective(page, objectiveId);
    if (last.isCompleted) {
      await dismissDialogs(page);

      return true;
    }
    if (elapsed < timeoutMs) await simAdvance(page, Math.min(250, timeoutMs - elapsed));
  }
  const open = (last?.conditions ?? []).map((c, i) => (c.isSatisfied ? null : `#${i} ${c.type}`)).filter(Boolean);
  const msg = `${objectiveId} not complete after ${timeoutMs / 1000}s (active=${last?.isActive}); unmet: ${open.join(', ') || '(none)'}${last?.error ? `; ${last.error}` : ''}`;
  if (PROBE_MODE) {
    expect.soft(false, msg).toBe(true);

    return false;
  }
  throw new Error(msg);
}

/** The scenario ends on the Mission Complete modal */
export async function expectMissionComplete(page: Page, timeoutMs = 30000): Promise<void> {
  const modal = page.locator('.complete-modal');
  await advanceUntil(page, () => isShown(modal), { maxMs: timeoutMs, message: 'Mission Complete modal shows' });
}

// ---------------------------------------------------------------------------
// Added for S5+: workload priority and the Notebook hypothesis form
// ---------------------------------------------------------------------------

/** workloads.setPriority(cardId, weight): pick the priority in the card's select (Background / Routine / Mission) */
export async function workloadsSetPriority(page: Page, cardId: string, priority: 'background' | 'routine' | 'mission'): Promise<void> {
  await closeCloseup(page);
  await goInside(page);
  const d = await setPanelOpen(page, /Workloads|MissionRunner/u, true);
  await selectMissionApp(d, cardId);
  await d.locator('select[data-wl-priority]').selectOption(priority);
  await expect(d.locator('select[data-wl-priority]')).toHaveValue(priority);
  await setPanelOpen(page, /Workloads|MissionRunner/u, false);
}

/** Field view: N opens the page; the conclusion is one sentence built from choices, the entries are clicked */
async function writeConclusion(page: Page, h: { scope: string; target: string; cause?: string; confidence?: string; cites: number | 'all' }): Promise<void> {
  await dismissDialogs(page);
  await setPanelOpen(page, /Notebook/u, true);
  const book = notebookPage(page);
  const act = (what: string, value: string): Locator => book.locator(`[data-do="${what}"][data-value="${value}"]`);
  const older = book.locator('[data-do="older"]');
  while ((await older.count()) > 0) await older.first().click();
  const ids = await book.locator('[data-do="cite"]').evaluateAll((rows) => rows.map((n) => (n as HTMLElement).dataset.value ?? ''));
  for (const id of h.cites === 'all' ? ids : ids.slice(0, h.cites)) {
    await act('cite', id).click();
    await expect(act('cite', id)).toHaveAttribute('aria-pressed', 'true');
  }
  if (h.cause) {
    await act('pick', 'cause').click();
    await act('cause', h.cause).click();
  }
  await act('pick', 'place').click();
  await act('tab', h.scope).click();
  await act('place', h.target).click();
  if (h.confidence) {
    await act('pick', 'sure').click();
    await act('sure', h.confidence).click();
  }
  await book.locator('[data-do="save"]').click();
  await expect(book).toContainText(/Written down at/u);
  await page.keyboard.press('Escape');
  await expect(book).toBeHidden();
}

/**
 * Add a hypothesis in the Notebook ("I suspect ... Add hypothesis"). `cites` is
 * a count (the first N entries listed) or all entries when 'all'.
 */
export async function notebookAddHypothesis(page: Page, h: { scope: string; target: string; cause?: string; confidence?: string; cites: number | 'all' }): Promise<void> {
  await closeCloseup(page);
  await goInside(page);
  if (await isFieldView(page)) return writeConclusion(page, h);
  const d = await setPanelOpen(page, /Notebook/u, true);
  await d.locator('[data-nb-pick="scope"]').click();
  await d.locator(`input[data-nb-scope][value="${h.scope}"]`).check();
  // Selecting an already checked choice does not emit change; close its sheet explicitly.
  if (await d.locator('[data-nb-picker="scope"]').isVisible()) await d.locator('[data-nb-picker="scope"] [data-nb-act="close-picker"]').click();
  await d.locator('[data-nb-pick="target"]').click();
  await d.locator(`input[data-nb-target][value="${h.target}"]`).check();
  if (await d.locator('[data-nb-picker="target"]').isVisible()) await d.locator('[data-nb-picker="target"] [data-nb-act="close-picker"]').click();
  if (h.cause) {
    await d.locator('[data-nb-pick="cause"]').click();
    const cause = d.locator('input[type="text"][data-nb-cause]');
    if (await cause.count()) {
      await cause.fill(h.cause);
    } else {
      await d.locator(`input[data-nb-cause][value="${h.cause}"]`).check();
    }
    if (await d.locator('[data-nb-picker="cause"]').isVisible()) await d.locator('[data-nb-picker="cause"] [data-nb-act="close-picker"]').click();
  }
  if (h.confidence) {
    await d.locator('[data-nb-pick="confidence"]').click();
    await d.locator(`input[data-nb-confidence][value="${h.confidence}"]`).check();
    if (await d.locator('[data-nb-picker="confidence"]').isVisible()) await d.locator('[data-nb-picker="confidence"] [data-nb-act="close-picker"]').click();
  }
  let marked = 0;
  const seen = new Set<string>();
  while (true) {
    const ids = await d.locator('input[data-nb-cite]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nb-cite') ?? ''));
    for (const id of ids) {
      if (seen.has(id) || (h.cites !== 'all' && marked >= h.cites)) continue;
      seen.add(id);
      await d.locator(`input[data-nb-cite="${id}"]`).check();
      marked++;
    }
    const older = d.locator('[data-nb-act="older"]');
    if ((await older.isDisabled()) || (h.cites !== 'all' && marked >= h.cites)) break;
    await older.click();
  }
  await activate(page, d.locator('button[data-nb-act="add"]'), 'Add hypothesis');
  await expect(d).toContainText(/Hypothesis saved/u);
  await setPanelOpen(page, /Notebook/u, false);
}

// ---------------------------------------------------------------------------
// Added for S7+: the "Records and notices" panel (equipment ledger)
// ---------------------------------------------------------------------------

/** equipment.submitCorrection(requestId): press the request's button; `pick` chooses the new value in its select when the player must */
export async function recordsRequestCorrection(page: Page, requestId: string, pick?: string): Promise<string> {
  await closeCloseup(page);
  await goInside(page);
  const d = await setPanelOpen(page, /Records and notices/u, true);
  const req = d.locator(`[data-frp-req="${requestId}"]`);
  await expect(req, `correction request ${requestId} is offered`).toBeVisible();
  if (pick) {
    await req.locator(`input[type="radio"][data-rp-pick][value="${pick}"]`).check();
  }
  await req.locator('button[data-rp-act="request"]').click();
  await expect(d.locator('[data-frp="msg"]')).toContainText(/Request filed/u);
  const msg = (await d.locator('[data-frp="msg"]').innerText()).trim();
  await setPanelOpen(page, /Records and notices/u, false);

  return msg;
}

/** equipment.accept(unitId): press "Initial here"; returns the panel message */
export async function recordsAcceptUnit(page: Page, unitId: string): Promise<string> {
  await closeCloseup(page);
  await goInside(page);
  const d = await setPanelOpen(page, /Records and notices/u, true);
  const btn = d.locator(`button[data-rp-act="accept"][data-rp-unit="${unitId}"]`);
  await expect(btn, `Initial here offered for ${unitId}`).toBeVisible();
  await btn.click();
  await expect(d.locator('[data-frp="msg"]')).toContainText(/accepted\.|Not accepted/u);
  const msg = (await d.locator('[data-frp="msg"]').innerText()).trim();
  await setPanelOpen(page, /Records and notices/u, false);

  return msg;
}

/**
 * Counterexample helper: fill the form like recordsSubmit, expect Check to refuse it, and return the panel's
 * per-field notes (so the spec can assert the reason). Fails if the form is accepted.
 */
export async function recordsExpectRefused(page: Page, formId: string, input: Record<string, RecordField>, reason?: RegExp): Promise<string> {
  let refusal = '';
  try {
    await recordsSubmit(page, formId, input);
  } catch (e) {
    refusal = String((e as Error).message);
  }
  expect(refusal, `form ${formId} should have been refused on Check`).toMatch(/refused on Check/u);
  if (reason) expect(refusal, `form ${formId} refusal reason`).toMatch(reason);

  return refusal;
}

/** Text of the Mission Complete modal's Field diagnosis section (debrief lines and score notes) */
export async function readDebrief(page: Page): Promise<string> {
  const section = page.locator('.complete-modal .field-diagnosis');
  await expect(section).toBeAttached({ timeout: 15000 });
  // The modal reveals its text progressively; wait for the lines to be there
  await expect.poll(async () => (await section.textContent()) ?? '', { timeout: 15000 }).toMatch(/Fixes with earlier evidence/u);

  return ((await section.textContent()) ?? '').replace(/\s+/gu, ' ');
}

/** Press Inspect on a workload card, as a player does to see what the workload uses (the S5 attribution gate). */
export async function workloadsInspect(page: Page, cardId: string): Promise<void> {
  await closeCloseup(page);
  await goInside(page);
  const d = await setPanelOpen(page, /Workloads|MissionRunner/u, true);
  await selectMissionApp(d, cardId);
  await d.locator('button[data-wl-act="inspect"]').click();
}

/** Point at a plug or cable in the open right-click menu of a part, so that its own actions are the last panel */
export async function menuPlug(page: Page, target: string): Promise<void> {
  const list = page.locator('.pp-menu [data-item="plugs"]');
  if (await list.count()) await list.hover();
  const plug = page.locator(`.pp-menu [data-item="child:${target}"]`);
  await plug.hover();
  await expect(plug).toHaveAttribute('aria-expanded', 'true');
}
