import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, dismissDialogIfPresent, waitForQuizToAppear } from '../utils/simulation-helpers';

/**
 * axe-core over the screens of the first mission: the campaign list, the mission list, the opening, the brief, a question
 * and the panels of the computer (#288). It fails on a serious or critical finding. An automated check sees only a part
 * of the barriers: it says nothing about how the mission sounds in a screen reader. SR_SHOTS=<folder> keeps the pictures
 * and the full list of findings.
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
