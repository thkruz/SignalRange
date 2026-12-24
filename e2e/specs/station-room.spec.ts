import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { goTo } from '../utils/room-helpers';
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
  await room.getByRole('button', { name: 'All places' }).click();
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

test('the units are read and worked at the rack of the home station', async ({ page }) => {
  test.setTimeout(240000);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  const mission = new MissionControlPage(page);
  await mission.gotoScenario('nats', 'nats-sandbox');
  const rooms = await page.request.head('/cctv/vermont/indoor/rooms.json');
  const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');

  const room = page.locator('.station-room');
  const units = room.getByRole('group', { name: 'Units of VT-01' });
  const readout = room.locator('.station-room-readout');
  const said = room.locator('.station-room-said');
  const button = (name: string) => room.getByRole('button', { name, exact: true });
  const see = async (spot: string, file: string): Promise<void> => {
    await expect(room).toHaveAttribute('data-spot', spot);
    // The walk and the tags need a moment before the picture is worth keeping
    await page.waitForTimeout(6000);
    await page.screenshot({ path: test.info().outputPath(`${file}.png`) });
  };
  await expect(room).toHaveAttribute('data-seat', 'standing', { timeout: 90000 });
  // The units are offered at their rack only
  await expect(button('GPSDO A')).toBeHidden();
  await goTo(page, 'Rack 1');

  // By keyboard alone
  await button('GPSDO A').focus();
  await page.keyboard.press('Enter');
  await expect(readout).toContainText(/Clock \d\d:\d\d:\d\d/u);
  await see('gpsdo', 'gpsdo');
  await button('Transmit modem 1').click();
  await expect(readout).toContainText('TX frequency');
  await see('tx-modem', 'tx-modem');
  await button('Antenna control unit').click();
  await expect(readout).toContainText('Azimuth');
  const azimuth = (await readout.textContent())?.match(/Azimuth [-\d.]+, elevation [-\d.]+/u)?.[0] ?? 'no azimuth';
  await see('acu', 'acu');
  await goTo(page, 'Amplifiers');
  await expect(readout).toContainText('Amplifier A');
  await see('amplifiers', 'amplifiers');

  await goTo(page, 'Rack 1');
  await button('Redundancy controller').click();
  await expect(readout).toContainText('Control: Remote');
  await see('redundancy', 'redundancy-remote');
  await button('Local').click();
  await expect(said).toHaveText('Leave this as it is.');
  await expect(readout).toContainText('Control: Remote');
  await see('redundancy', 'redundancy-refused');

  await page.evaluate(() => {
    const { __srTest } = window as unknown as { __srTest: { declareRoomStep(step: unknown): void } };
    __srTest.declareRoomStep({ conditions: [{ type: 'hpa-control-set', params: { control: 'local' } }] });
  });
  await button('Local').click();
  await expect(readout).toContainText('Control: Local');
  await expect(button('Local')).toHaveAttribute('aria-pressed', 'true');
  await see('redundancy', 'redundancy-local');
  await button('Remote').click();
  await expect(readout).toContainText('Control: Remote');

  // Another station on the console does not move the rooms
  await button('Sit down at the computer').click();
  await expect(room).toHaveAttribute('data-seat', 'seated', { timeout: 15000 });
  await mission.selectGroundStation('ME-02');
  await page.getByRole('button', { name: 'Stand up' }).click();
  await expect(room).toHaveAttribute('data-seat', 'standing', { timeout: 15000 });
  await goTo(page, 'Rack 1');
  await button('Antenna control unit').click();
  await expect(units).toBeVisible();
  await expect(readout).toContainText(azimuth);

  // A reload while standing at a unit starts over in the operations room
  await page.reload();
  await expect(room).toHaveAttribute('data-spot', 'operations', { timeout: 90000 });
});
