import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

const OUT = 'if-hybrid:Combiner output';
const IN = 'rx-modem.A:Receiver A input';

test('the station check finds a receiver that an edit overloads', async ({ page }) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    (window as unknown as { DEVELOPER_MODE: boolean }).DEVELOPER_MODE = true;
  });
  await page.goto('/level-editor/vt-01');
  const rooms = await page.request.head('/cctv/vermont/indoor/rooms.json');
  const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  test.skip(!hasGpu || !(rooms.headers()['content-type'] ?? '').includes('json'), 'no hardware 3D or no indoor models here');

  const editor = page.locator('.level-editor');
  const status = editor.locator('.level-editor-status');
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  const problems = editor.getByRole('region', { name: /^Problems/u });
  const checked = () => expect(editor).toHaveAttribute('data-checked', 'true', { timeout: 20000 });
  const click = async (method: 'screenOfPart' | 'screenOfPort', ref: string) => {
    const canvas = await page.locator('.level-editor-canvas').boundingBox();
    const find = () => page.evaluate(([m, r]) => window.levelEditor?.[m](r), [method, ref] as const);
    await expect.poll(find, `${ref} is on screen`).toBeTruthy();
    const point = await find();
    await page.mouse.click((canvas?.x ?? 0) + (point?.x ?? 0), (canvas?.y ?? 0) + (point?.y ?? 0));
  };
  await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120000 });
  await checked();
  await expect(problems.locator('.is-error').filter({ hasText: 'highest level' })).toHaveCount(0);
  await expect(problems.locator('.is-approved')).toHaveCount(5);

  // The transmit side goes straight into the receiver, without the level control in between
  const goTo = (name: string) => editor.getByRole('combobox', { name: 'Go to' }).selectOption(name);
  await goTo('racks-rear');
  for (const [ref, id] of [
    [OUT, 'link-8'],
    [IN, 'link-48'],
  ]) {
    // The hybrid is behind cables from afar; the modem is in full view from the place of the rear racks
    if (ref === OUT) {
      await page.evaluate(() => window.levelEditor?.lookAtPart('if-hybrid'));
    } else {
      await goTo('racks-rear');
      await page.mouse.move(600, 450);
      await page.mouse.wheel(0, 150);
    }
    await click('screenOfPart', ref.split(':')[0]);
    const row = editor.getByRole('listitem').filter({ hasText: `${id}:` });
    await row.getByRole('button', { name: 'Remove cable' }).click();
    await expect(status).toHaveText(`Removed ${id}.`);
  }
  await button('Cables').click();
  for (const ref of [OUT, IN]) {
    await page.evaluate((r) => window.levelEditor?.lookAt(r, 0.5), ref);
    await click('screenOfPort', ref);
  }
  await expect(status).toContainText('Added link-');
  await checked();
  await button('Cables').click();

  const finding = problems.locator('li.is-error').filter({ hasText: 'Receiver A input' }).filter({ hasText: 'limit -10 dBm' });
  await expect(finding).toHaveCount(1);
  await expect(finding).toContainText('Error');

  // From another place, a click brings the camera to the input
  await goTo('bench');
  const place = () => page.evaluate((r) => window.levelEditor?.screenOfPort(r), IN);
  const before = await place();
  await finding.getByRole('button').click();
  await expect.poll(async () => JSON.stringify(await place())).not.toBe(JSON.stringify(before));
  await finding.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('overload.png') });
  const canvas = await page.locator('.level-editor-canvas').boundingBox();
  const seen = await place();
  expect(seen?.x).toBeGreaterThan(0);
  expect(seen?.x).toBeLessThan(canvas?.width ?? 0);
  expect(seen?.y).toBeGreaterThan(0);
  expect(seen?.y).toBeLessThan(canvas?.height ?? 0);

  // More edits, for the time from an edit to the new list
  for (let i = 0; i < 6; i++) {
    await button(i % 2 ? 'Redo' : 'Undo').click();
    await checked();
  }
  // As a developer sees it: from the click that adds the cable again to the frame that has the error in the list
  await button('Undo').click();
  await checked();
  const painted = await page.evaluate(async () => {
    const side = document.querySelector('.level-editor') as HTMLElement;
    const redo = [...side.querySelectorAll('button')].find((b) => b.textContent === 'Redo');
    const hasFinding = () => [...side.querySelectorAll('[data-section="problems"] .is-error')].some((li) => li.textContent?.includes('limit -10 dBm'));
    const [was, started] = [hasFinding(), performance.now()];
    redo?.click();
    while (hasFinding() === was && performance.now() - started < 5000) await new Promise(requestAnimationFrame);

    return performance.now() - started;
  });
  console.log(`station check ms, click to the frame with the error: ${painted.toFixed(0)}`);
  await checked();
  const ms = await page.evaluate(() => [...(window.levelEditor?.checkMs ?? [])]);
  // The first is the check at opening, while the room still loads
  const edits = ms.slice(1).map((m) => m.first);
  console.log(`station check ms, first list/with new lengths/check alone: ${ms.map((m) => `${m.first.toFixed(0)}/${m.laid.toFixed(0)}/${m.check.toFixed(0)}`).join(' ')}`);
  expect(Math.max(...edits)).toBeLessThan(500);
  expect(painted).toBeLessThan(500);
  expect(errors).toEqual([]);
});
