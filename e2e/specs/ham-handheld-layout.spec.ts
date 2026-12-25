import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { inspectItem, onRadio, openStationTab, openTechScenario, pttTransmit, repairFault, reviewMissionBrief, tuneRadio } from '../utils/ham-tech-helpers';

test.use({ testClock: true });

/** What the operator needs to make a call, by test id; the card lines are the call controls */
const NEEDED = ['transmit', 'release', 'target', 'hold', 'intent-cq', 'intent-call', 'intent-reply', 'intent-identify', 'intent-message'];

/** Everything needed that is cut off or covered, with nothing scrolled first. Empty = all in view. */
const outOfView = (page: Page): Promise<string[]> =>
  page.evaluate((keys) => {
    const bad: string[] = [];
    const check = (name: string, el: Element | null | undefined): void => {
      if (!el) return void bad.push(`${name}: missing`);
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return void bad.push(`${name}: not shown`);
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return void bad.push(`${name}: cut off by the window`);
      // Quarter points: the card is turned a little, so the corners of two lines may touch
      for (const [fx, fy] of [
        [0.25, 0.25],
        [0.5, 0.5],
        [0.75, 0.75],
      ]) {
        const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (!hit || !el.contains(hit)) return void bad.push(`${name}: covered by ${hit?.className ?? 'nothing'}`);
      }
    };
    const room = document.querySelector('.trx-room[data-form="handheld"]');
    check('microphone', room?.querySelector('.trx-mic'));
    for (const k of keys) check(k, document.querySelector(`[data-testid="ham-ptt-ht-${k}"]`));
    if (room && (room.scrollTop > 0 || room.scrollHeight > room.clientHeight + 1)) bad.push(`scrolls: ${room.scrollHeight} in ${room.clientHeight}`);
    const mic = room?.querySelector('.trx-mic')?.getBoundingClientRect();
    const body = room?.querySelector('.trx-body')?.getBoundingClientRect();
    if (!mic || !body || mic.left < body.right) bad.push('microphone is not beside the radio');

    return bad;
  }, NEEDED);

for (const size of [
  { width: 1600, height: 1000 },
  { width: 1280, height: 720 },
]) {
  test(`handheld controls fit without scrolling at ${size.width}x${size.height}`, async ({ page, missionControlPage: mc }, info) => {
    test.setTimeout(240000);
    await page.setViewportSize(size);
    await openTechScenario(page, mc, 'ham-tech-s03');
    await reviewMissionBrief(page, mc);
    await openStationTab(page, mc);

    // Refused: the card is at its tallest, with the station list and the refusal text
    await (await onRadio(page, 'ht', 'ham-ptt-ht-intent-call')).click();
    await page.getByTestId('ham-ptt-ht-transmit').click();
    await expect(page.getByTestId('ham-ptt-ht-refusal')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`refused-${size.width}.png`) });
    expect.soft(await outOfView(page), 'refused').toEqual([]);

    await inspectItem(page, 'ht');
    await inspectItem(page, 'ht-ant');
    await repairFault(page, 'ht-battery');
    await tuneRadio(page, 'ht', 146.52);
    await (await onRadio(page, 'ht', 'ham-ptt-ht-intent-call')).click();
    await page.screenshot({ path: info.outputPath(`idle-${size.width}.png`) });
    expect.soft(await outOfView(page), 'idle').toEqual([]);

    await pttTransmit(page, 'ht', { kind: 'call', target: 'W0SRC' }, 30);
    await expect(page.locator('.trx-lamp-tx.is-lit').first()).toBeVisible();
    await page.screenshot({ path: info.outputPath(`tx-${size.width}.png`) });
    expect.soft(await outOfView(page), 'transmitting').toEqual([]);
  });
}
