import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, dismissDialogIfPresent, waitForQuizToAppear } from '../utils/simulation-helpers';

/**
 * axe-core over the screens of the first mission: the campaign list, the mission list, the opening, the brief, a question
 * and the panels of the computer (#288). It fails on a serious or critical finding. An automated check sees only a part
 * of the barriers: it says nothing about how the mission sounds in a screen reader. SR_SHOTS=<folder> keeps the pictures
 * and the full list of findings. The second test plays the first objective with the keys only.
 */
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1920, height: 1080 } });
test.setTimeout(400_000);

const AXE = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const SHOTS = process.env.SR_SHOTS;

interface Finding {
  screen: string;
  id: string;
  impact: string;
  nodes: number;
  examples: string[];
}

const findings: Finding[] = [];

async function check(page: Page, screen: string): Promise<void> {
  // Panels fade in; a half faded text has a contrast that nobody sees
  await page.waitForTimeout(1500);
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(AXE);
  const found = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run: (root: object, options: object) => Promise<{ violations: AxeRule[] }> } };
    interface AxeRule {
      id: string;
      impact: string;
      nodes: { target: unknown[]; html: string; any: { message: string }[] }[];
    }
    // The name in the header is the logo in the brand red; a logo has no contrast rule
    const { violations } = await axe.run({ exclude: ['.header-main-title'] }, { resultTypes: ['violations'] });
    return violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.length,
      examples: v.nodes.slice(0, 12).map((n) => `${n.target.join(' ')} | ${n.html.slice(0, 110)} | ${n.any[0]?.message.slice(0, 130) ?? ''}`),
    }));
  });
  findings.push(...found.map((f) => ({ screen, ...f })));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${screen}.png` });
}

test('the first mission has no serious axe finding', async ({ page }, info) => {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  const mission = new MissionControlPage(page);
  await page.goto('/');
  await page.waitForLoadState('load');
  await check(page, 'campaigns');
  await page.goto('/campaigns/nats');
  await page.waitForLoadState('load');
  await check(page, 'missions');

  await mission.gotoScenario('nats', 'nats-scenario1');
  const start = page.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true });
  await start.waitFor({ timeout: 90_000 });
  await check(page, 'opening');
  await start.click();
  const room = page.locator('.station-room');
  await expect(room).toHaveAttribute('data-seat', 'standing', { timeout: 60_000 });
  await check(page, 'room');
  await room.getByRole('button', { name: 'Mission brief' }).click();
  await expect(page.locator('#draggable-html-box-mission-brief')).toBeVisible();
  await check(page, 'brief');
  await mission.closeMissionBrief();
  await room.getByRole('button', { name: 'Checklist' }).first().click();
  const checklist = page.locator('.objective-item.active').first();
  await expect(checklist).toBeVisible();
  await check(page, 'checklist');
  await page.keyboard.press('Escape');
  await expect(checklist).toBeHidden();
  await waitForQuizToAppear(page);
  await check(page, 'question');
  await answerQuizByText(page, "Yes, I've read the mission brief and I'm ready to proceed.");

  const spot = room.getByRole('button', { name: 'Sit down at the computer', exact: true }).and(page.locator('.station-room-spot'));
  if (!(await spot.isVisible())) await room.getByRole('button', { name: 'All places', exact: true }).click();
  await spot.click();
  await expect(room).toHaveAttribute('data-seat', 'seated', { timeout: 20_000 });
  await mission.selectGroundStation('VT-01');
  await mission.selectTab('gps-timing');
  await waitForQuizToAppear(page);
  await check(page, 'gps-timing');
  await answerQuizByText(page, 'Locked (green) - stable frequency reference');
  await dismissDialogIfPresent(page);
  for (const tab of ['rx-analysis', 'tx-chain', 'acu-control', 'dashboard']) {
    await mission.selectTab(tab);
    await check(page, tab);
  }

  const lines = findings.map((f) => `${f.screen} ${f.impact} ${f.id} x${f.nodes}\n    ${f.examples.join('\n    ')}`).join('\n');
  await info.attach('axe-findings', { body: lines, contentType: 'text/plain' });
  if (SHOTS) (await import('node:fs')).writeFileSync(`${SHOTS}/findings.txt`, lines);
  expect(findings.filter((f) => f.impact === 'serious' || f.impact === 'critical').map((f) => `${f.screen}: ${f.id} x${f.nodes}`)).toEqual([]);
});

const DOCS = 'https://docs.signalrange.space/**';
/** The docs site, as it is to be once it sends Escape on */
const DOCS_PAGE = `<!doctype html><html lang="en"><title>Brief</title><a href="#a">A link</a><script>
  addEventListener('keydown', (e) => e.key === 'Escape' && parent.postMessage({ type: 'signalrange:escape' }, '*'));
</script></html>`;

interface Stop {
  name: string;
  isCovered: boolean;
}

/** The control that has the focus, and if something else is drawn on its middle */
const stopHere = (page: Page): Promise<Stop | null> =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const { left, top, width, height } = el.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    const name = `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/gu, ' ').slice(0, 40)}"`;
    return { name, isCovered: !hit || !(el.contains(hit) || hit.contains(el)) || getComputedStyle(el).opacity === '0' };
  });

/** Every Tab stop once round, from where the focus is */
async function walk(page: Page, screen: string): Promise<string[]> {
  const stops: Stop[] = [];
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    const stop = await stopHere(page);
    if (!stop) continue;
    if (stops.length > 0 && stop.name === stops[0].name) break;
    stops.push(stop);
  }
  console.log(`${screen}: ${stops.length} stops\n  ${stops.map((s) => (s.isCovered ? 'COVERED ' : '') + s.name).join('\n  ')}`);
  expect(stops.length, `${screen}: Tab stops`).toBeGreaterThan(0);
  expect(
    stops.filter((s) => s.isCovered).map((s) => s.name),
    `${screen}: covered Tab stops`
  ).toEqual([]);
  return stops.map((s) => s.name);
}

test('the first objective can be done with the keys, and Tab never goes behind a window', async ({ page }) => {
  await page.route(DOCS, (route) => route.fulfill({ contentType: 'text/html', body: DOCS_PAGE }));
  const press = (key: string): Promise<void> => page.keyboard.press(key);

  await page.goto('/campaigns/nats');
  const row = page.locator('.selection-item[data-scenario-id="nats-scenario1"]');
  await row.focus();
  if ((await row.getAttribute('aria-pressed')) !== 'true') await press('Enter');
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toBeFocused();
  await press('Enter');
  await page.waitForURL(/\/scenarios\/nats-scenario1/u);

  const start = page.locator('.scene-modal[open]').getByRole('button', { name: 'Start', exact: true });
  await start.waitFor({ timeout: 90_000 });
  expect(await walk(page, 'opening')).toHaveLength(2);
  await start.focus();
  await press('Enter');

  const talk = page.locator('.dialog-overlay.dialog-visible');
  const talkThrough = async (screen: string): Promise<void> => {
    await talk.waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    const stops = await walk(page, screen);
    expect(
      stops.every((name) => /dialog/u.test(name)),
      stops.join(', ')
    ).toBe(true);
    await expect(async () => {
      if (await talk.isVisible()) await press('Enter');
      await page.waitForTimeout(700);
      expect(await talk.count()).toBe(0);
    }).toPass({ timeout: 60_000 });
  };
  await talkThrough('first conversation');
  const brief = page.locator('.station-room').getByRole('button', { name: 'Mission brief' });
  await expect(brief).toBeFocused();
  const inRoom = await walk(page, 'room');
  expect(inRoom.length).toBeGreaterThan(5);

  // Forward out of the page of the brief to its Close button, and Escape from inside that page
  const box = page.locator('#draggable-html-box-mission-brief');
  const link = page.frameLocator('#draggable-html-box-mission-brief iframe').getByRole('link');
  await brief.focus();
  await press('Enter');
  await link.focus();
  await press('Tab');
  await expect(box.locator('.draggable-html-box__foot-close')).toBeFocused();
  expect((await stopHere(page))?.isCovered).toBe(false);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/keys-brief.png` });
  await press('Enter');
  await expect(box).toBeHidden();
  await expect(brief).toBeFocused();
  await press('Enter');
  await link.focus();
  await press('Escape');
  await expect(box).toBeHidden();
  await expect(brief).toBeFocused();

  const open = page.locator('.pending-quiz-indicator.show .pending-quiz-indicator__open-btn');
  await open.waitFor({ timeout: 60_000 });
  expect((await walk(page, 'room with a question')).join()).toContain('Open Quiz');
  // The watch is the last thing the Tab key passes before Open Quiz
  await page.locator('.mc-watch:visible').first().focus();
  await press('Tab');
  await expect(open).toBeFocused();
  await press('Enter');
  const answer = page.locator('#quiz-modal .quiz-option-btn', { hasText: "I've read the mission brief" });
  await answer.focus();
  await press('Enter');
  await expect(page.locator('#quiz-continue-btn')).toBeFocused();
  expect(await walk(page, 'answered question')).toHaveLength(1);
  await press('Enter');

  await talkThrough('second conversation');
  await expect(brief).toBeFocused();
  expect((await stopHere(page))?.isCovered).toBe(false);
});
