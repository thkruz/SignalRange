import type { Locator } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { CAMP_PART_LOCATIONS, cameraStill, readFieldStatus, readObjective } from '../utils/frontline-helpers';
import { Keys } from '../utils/keyboard';

/**
 * Frontline S1 "Take Over the Training Post" in the 3D camp, with the keyboard alone and the look preference players get:
 * Tab to everything, Enter and Space to use it, and the kit keys the game names (C, R, F).
 */
test.use({ viewport: { width: 1600, height: 900 } });

test('frontline S1 is played to the end with the keyboard only', async ({ page }, info) => {
  test.setTimeout(8 * 60 * 1000);
  const keys = new Keys(page);
  const press = page.keyboard.press.bind(page.keyboard);
  const picture = (name: string): Promise<Buffer> => page.screenshot({ path: info.outputPath(`${name}.png`) });
  const closeup = page.locator('#part-closeup-modal');
  const clipboard = page.locator('.held-board[data-held="clipboard"]');
  const inHand = page.locator('dialog[open], .held-board[data-held], .radio-panel:not([hidden])').filter({ visible: true });

  /** Escape, once for each thing in front, and nobody speaks */
  const putAway = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) {
      await keys.listen();
      if ((await inHand.count()) === 0) break;
      await press('Escape');
      await page.waitForTimeout(400);
    }
    await expect(inHand).toHaveCount(0);
    await cameraStill(page);
  };
  const goTo = async (view: 'inside' | 'outside'): Promise<void> => {
    await putAway();
    const flap = page.locator(`#site-stage [data-action="go-${view}"]`).first();
    if ((await flap.count()) === 0) return;
    await keys.press(flap, `the tent door (${view})`);
    if (view === 'outside') await keys.press(page.locator('#tent-confirm'), 'Step outside');
    await expect(flap).toHaveCount(0);
    await cameraStill(page);
  };
  const lookAt = async (part: string): Promise<void> => {
    const { view, hotspot, target } = CAMP_PART_LOCATIONS[part];
    await goTo(view);
    await keys.press(page.locator(`#site-stage [data-hotspot="${hotspot}"]`), hotspot);
    await expect(closeup).toBeVisible();
    await cameraStill(page); // the points are hidden while it walks
    const point = closeup.locator(`[data-target="${target}"]`).first();
    await keys.press(point, `point ${target}`);
    await expect(point).toHaveClass(/pp-selected/u);
  };
  const inspect = async (part: string): Promise<void> => {
    await lookAt(part);
    const before = await closeup.innerText();
    await keys.press(closeup.locator('#pcu-faceplate [data-fp-control][data-verb="inspect"]'), `Inspect of ${part}`);
    await expect.poll(async () => (await closeup.innerText()) !== before, { message: `a result for ${part}` }).toBe(true);
  };
  const done = (id: string): Promise<void> => expect.poll(async () => (await readObjective(page, id)).isCompleted, { timeout: 25000, message: `${id} is done` }).toBe(true);
  const lastSample = (): Promise<string | null> =>
    page.evaluate(() => (window as unknown as { __fieldStatus: () => { lastSampleIds?: Record<string, string | null> } }).__fieldStatus().lastSampleIds?.skylink ?? null);
  /** `take` gives a new reading of the SkyLink service */
  const reading = async (what: string, take: () => Promise<void>): Promise<void> => {
    const before = await lastSample();
    await take();
    await expect.poll(lastSample, { timeout: 15000, message: `a new reading: ${what}` }).not.toBe(before);
  };
  const app = async (name: RegExp): Promise<void> => {
    const laptop = page.getByRole('dialog', { name: 'Laptop', exact: true });
    if (!(await laptop.isVisible())) {
      await lookAt('laptop');
      await keys.press(closeup.locator('[data-open-laptop]'), 'Open the laptop');
      await expect(laptop).toBeVisible();
    }
    await keys.press(page.getByRole('navigation', { name: 'Laptop applications' }).getByRole('button', { name }).first(), `the application ${name.source}`);
  };
  const probe = (): Promise<void> =>
    reading('local probe', async () => {
      await app(/^NetProbe$/u);
      await keys.press(page.locator('[data-np-host="skylink"][data-np-layer="local"]'), 'the host');
      await keys.press(page.locator('.np-cmd[data-np-metrics~="status"]').first(), 'the command');
    });
  const terminal = (): Promise<void> =>
    reading('terminal application', async () => {
      await app(/SkyLink/iu);
      await keys.press(page.locator('[data-screen="home"]'), 'Home');
    });
  /** The records on the clipboard; true for a tick or a round button that is on already */
  const fill = async (key: string): Promise<void> => {
    await keys.press(clipboard.locator(`button[data-hf-fill="${key}"]`), `latest reading for ${key}`, 'Space');
    await expect.poll(() => clipboard.locator(`[data-hf-field="${key}"]`).first().inputValue()).not.toBe('');
  };
  const choose = async (group: Locator, option: Locator, what: string): Promise<void> => {
    await expect(option, `${what} is offered`).toBeAttached({ timeout: 10000 });
    for (let i = 0; i < 12 && !(await option.isChecked()); i++) {
      await keys.to(group, `the group of ${what}`, 200);
      // Space takes the one with the focus; an arrow goes to the next one and takes it
      await press((await keys.has(option)) ? 'Space' : 'ArrowDown');
      await page.waitForTimeout(150);
    }
    await expect(option).toBeChecked();
  };
  const field = (key: string, value: string): Promise<void> => {
    const group = clipboard.locator(`input[type="radio"][data-hf-field="${key}"]`);

    return choose(group, clipboard.locator(`input[type="radio"][data-hf-field="${key}"][value="${value}"]`), `${key} ${value}`);
  };
  const supportedRun = async (key: string): Promise<void> => {
    const run = (await readFieldStatus(page)).workloads.findLast((w) => w.status === 'supported');
    expect(run, 'a run that was supported').toBeTruthy();
    await field(key, run?.id ?? '');
  };
  const form = async (id: string): Promise<void> => {
    await goTo('inside');
    await press('c');
    await expect(clipboard).toBeVisible();
    const tab = clipboard.locator('.held-tabs [data-field-object="field-handover"]');
    await keys.press(tab, 'the page Handover');
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await choose(clipboard.locator('input[type="radio"][data-hf-form]'), clipboard.locator(`input[type="radio"][data-hf-form][value="${id}"]`), `the form ${id}`);
  };
  const file = async (): Promise<void> => {
    await keys.press(clipboard.locator('button[data-hf-act="check"]'), 'Check', 'Space');
    await expect(clipboard).toContainText('Everything checks out');
    await keys.press(clipboard.locator('button[data-hf-act="submit"]'), 'Submit', 'Space');
    await expect(clipboard).toContainText(/Submitted at/u);
  };

  await keys.watchPointer();
  await page.addInitScript(() => {
    Object.assign(window, { AUTO_CLOSE_DIALOGS: true, UNLOCK_ALL_SCENARIOS: true });
  });

  await test.step('choose the mission', async () => {
    await page.goto('/campaigns/frontline');
    await expect(page.locator('#scenario-selection-page')).not.toHaveAttribute('aria-busy', 'true', { timeout: 30000 });
    const row = page.locator('.scenario-list-item[data-scenario-id="frontline-scenario1"]');
    const phase = page.locator('.selection-phase').filter({ has: row }).locator('.selection-phase-toggle');
    if ((await phase.count()) > 0 && (await phase.getAttribute('aria-expanded')) !== 'true') await keys.press(phase, 'the phase');
    // The first mission is chosen already, so Enter on its row opens it
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await keys.press(row, 'the mission');
    await page.waitForURL(/scenarios\/frontline-scenario1$/u);
    const start = page.locator('.scene-modal .scene-start');
    await expect(start).toBeVisible({ timeout: 60000 });
    await keys.press(start, 'Start');
    await page.waitForFunction(() => '__site3d' in window && '__fieldStatus' in window, undefined, { timeout: 60000 });
    await cameraStill(page);
    const status = await page.evaluate(() => (window as unknown as { __site3d: { status(): string } }).__site3d.status());
    test.skip(status === 'failed', 'This machine has no 3D hardware');
  });

  await test.step('identify the equipment', async () => {
    for (const part of ['power-station', 'skylink-router', 'laptop', 'skylink-dish']) {
      await inspect(part);
      if (part === 'power-station') await picture('01-close-up');
    }
    await putAway();
    await expect(page.locator('.radio-notice')).toBeVisible({ timeout: 60000 });
    await press('f');
    await keys.press(page.locator('.radio-reply', { hasText: 'The battery supplies power, the router connects local devices' }), 'the answer');
    await keys.press(page.locator('.radio-continue'), 'Continue');
    await done('s1-identify-equipment');
  });

  await test.step('check the condition', async () => {
    for (const part of ['generator', 'skylink-cable', 'skylink-cable:dish', 'power-station', 'power-strip', 'skylink-cable:router']) await inspect(part);
    await done('s1-check-condition');
  });

  await test.step('establish the local service', async () => {
    await probe();
    await picture('02-laptop');
    await terminal();
    await done('s1-establish-connection');
  });

  await test.step('run the application check', async () => {
    await app(/^MissionRunner$/u);
    await keys.press(page.locator('button[data-wl-card="ola-check"]'), 'the application');
    const service = page.locator('select[data-wl-service]');
    if ((await service.inputValue()) !== 'skylink') await keys.pick(service, /SkyLink/iu, 'the service');
    await keys.press(page.locator('button[data-wl-act="start"]'), 'Start of the run');
    await expect.poll(async () => (await readFieldStatus(page)).workloads.at(-1)?.status, { timeout: 90000, message: 'the run is supported' }).toBe('supported');

    await putAway();
    await reading('endpoint report', async () => {
      await press('r');
      await keys.press(page.locator('.radio-panel .radio-channels'), 'the channels');
      const lcd = page.locator('.immersive-view [data-radio-lcd]');
      await keys.to(page.locator('[data-radio-knob="channel"]'), 'the channel knob');
      for (let i = 0; i < 12 && (await lcd.getAttribute('data-radio-channel')) !== 'operator'; i++) await press('ArrowRight');
      await expect(lcd).toHaveAttribute('data-radio-channel', 'operator');
      await keys.to(page.locator('[data-radio-ask="next"]'), 'the next question');
      for (let i = 0; i < 24 && (await lcd.getAttribute('data-radio-question')) !== 'skylink|application|'; i++) await press('Enter');
      await expect(lcd).toHaveAttribute('data-radio-question', 'skylink|application|');
      await picture('03-radio');
      await keys.press(page.locator('[data-radio-ptt]'), 'push to talk');
    });
    await done('s1-test-application');
  });

  await test.step('record the baseline', async () => {
    await reading('router light', async () => {
      await lookAt('skylink-router');
      await keys.press(page.locator('.immersive-view [data-fp-led][data-svc-service="skylink"][data-svc-layer="power"]').first(), 'the light of the router');
    });
    await probe();
    await terminal();
    await form('baseline');
    await field('service', 'skylink');
    for (const key of ['energy', 'power', 'local', 'registration']) await fill(key);
    await supportedRun('application');
    const boxes = clipboard.locator('input[data-hf-key="evidence"][data-hf-cite]');
    for (const list of ['[data-hf-row="evidence"] details.fhf-backing', 'details.fhf-older[data-hf-older="evidence"]']) {
      const summary = clipboard.locator(`${list}:not([open]) > summary`);
      if ((await summary.count()) > 0) await keys.press(summary, 'the older entries', 'Space');
    }
    for (const cite of await boxes.evaluateAll((els) => els.map((el) => el.getAttribute('data-hf-cite')))) {
      const box = clipboard.locator(`input[data-hf-key="evidence"][data-hf-cite="${cite}"]`);
      if (!(await box.isChecked())) await keys.press(box, `the entry ${cite}`, 'Space');
      await expect(box).toBeChecked();
    }
    await picture('04-clipboard');
    await file();
    await done('s1-record-baseline');
  });

  await test.step('hand over the post', async () => {
    await form('handover');
    await field('verified', 'skylink');
    await field('untested', 'camp-vsat');
    await supportedRun('run');
    await field('readiness', 'skylink-only');
    await file();
    await done('s1-hand-over-post');
    const complete = page.locator('.complete-modal');
    await expect(complete).toBeVisible({ timeout: 40000 });
    await keys.to(complete.getByRole('button').first(), 'a button of the results');
    await picture('05-complete');
  });
  await keys.expectNoPointer();
});
