import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

test('a mission in Vermont begins on foot, and the computer keeps its state', async ({ page }) => {
  test.setTimeout(240000);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  const mission = new MissionControlPage(page);
  await mission.gotoScenario('nats', 'nats-scenario1');
  const rooms = await page.request.head('/cctv/vermont/indoor/rooms.json');
  const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');

  const room = page.locator('.station-room');
  const spot = (name: string) => room.getByRole('button', { name, exact: true }).and(room.locator('.station-room-spot'));
  const opening = page.locator('.scene-modal[open]');
  await opening.getByRole('button', { name: 'Start', exact: true }).click({ timeout: 90000 });
  await expect(opening).toHaveCount(0);
  await expect(room).toHaveAttribute('data-seat', 'standing');
  await expect(room).toHaveAttribute('data-spot', 'operations');
  await expect(page.locator('.app-shell-main')).toHaveJSProperty('inert', true);

  // The mission goes on in the room: its papers open and its questions come up there
  await room.getByRole('button', { name: 'Mission brief' }).click();
  await expect(mission.missionBriefBox).toBeVisible();
  await mission.closeMissionBrief();
  await waitForQuizToAppear(page);
  await answerQuizByText(page, "Yes, I've read the mission brief and I'm ready to proceed.");

  await room.getByRole('button', { name: 'Checklist' }).click();
  await expect(mission.objectivesChecklist).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('checklist.png') });
  await mission.objectivesChecklist.locator('.draggable-box__close-btn, [id$="-close"]').first().click();
  await expect(mission.objectivesChecklist).toBeHidden();

  await page.mouse.move(800, 400);
  await page.mouse.down();
  await page.mouse.move(1000, 420, { steps: 5 });
  await page.mouse.up();
  await spot('Rack 1').click();
  await expect(room).toHaveAttribute('data-spot', 'racks');
  await expect(spot('Rack 1')).toHaveAttribute('aria-current', 'location');
  await page.keyboard.press('ArrowRight');
  await expect(room).toHaveAttribute('data-spot', 'racks-rear');
  await page.keyboard.press('Escape');
  await expect(room).toHaveAttribute('data-spot', 'operations');
  await expect(page.locator('dialog#game-menu[open]')).toHaveCount(0);

  await spot('Sit down at the computer').click();
  await expect(room).toHaveAttribute('data-seat', 'seated', { timeout: 15000 });
  await expect(room).toBeHidden();
  await mission.selectGroundStation('VT-01');
  await mission.selectTab('rx-analysis');
  const gain = page.locator('#lnb-gain');
  await expect(gain).toBeVisible();
  const other = Number(await gain.inputValue()) === 50 ? '51' : '50';
  await gain.fill(other);
  await gain.press('Tab');
  const clock = page.locator('#room-hud-watch-panel-time');

  await page.getByRole('button', { name: 'Stand up' }).click();
  await expect(room).toHaveAttribute('data-seat', 'standing', { timeout: 15000 });
  const before = await clock.textContent();
  await expect.poll(() => clock.textContent(), { timeout: 15000 }).not.toBe(before);

  await spot('Sit down at the computer').click();
  await expect(room).toHaveAttribute('data-seat', 'seated', { timeout: 15000 });
  await expect(page.locator('#tab-bar .nav-link.active')).toHaveAttribute('data-tab-id', /^rx-analysis/u);
  await expect.poll(async () => Number(await gain.inputValue())).toBe(Number(other));
});

test('a station without rooms begins at the computer', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  await new MissionControlPage(page).gotoScenario('nats-eu', 'nats-eu-scenario1');
  await waitForSimulationReady(page);
  await expect(page.locator('.app-shell-main')).toHaveJSProperty('inert', false);
  await expect(page.locator('.station-room')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Stand up' })).toHaveCount(0);
});
