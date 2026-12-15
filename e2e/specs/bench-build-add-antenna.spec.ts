import { expect, test } from '../fixtures/test-fixtures';
import { addPartByDrag, benchPoint, openOpenBench, receiverSnr, station } from '../utils/bench-build-helpers';

/**
 * Open bench (PDKW4): "add component -> antenna". A part dragged out of the drawer, or picked with Enter,
 * becomes a device on the bench; the drawer counts down; the receiver is untouched until it is wired.
 */
test.use({ viewport: { width: 1366, height: 768 } });

test('adds a vertical by dragging it out of the drawer and a Yagi with the keyboard', async ({ page }) => {
  await openOpenBench(page);
  const start = await station(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  const snr0 = (await receiverSnr(page)) as number;

  const vertical = await addPartByDrag(page, 'vertical', await benchPoint(page, 0.45, 0.45));
  await expect(page.getByTestId(`ham-bench-dev-${vertical}`)).toBeVisible();
  await expect(page.getByTestId('ham-bench-live')).toContainText('Added Second vertical antenna');
  await expect(page.getByTestId('ham-bench-part-vertical')).toHaveAttribute('aria-label', /0 left/u);
  await expect(page.getByTestId('ham-bench-part-vertical')).toHaveAttribute('aria-disabled', 'true');

  await page.getByTestId('ham-bench-part-yagi').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ham-bench-live')).toContainText('Added Dual-band Yagi');

  const after = await station(page);
  const antennas = after.devices.filter((d) => d.kind === 'antenna').map((d) => d.id);
  expect(antennas).toHaveLength(3);
  expect(after.devices.length).toBe(start.devices.length + 2);
  // Nothing is wired to the new parts yet: the same connections and the same reception
  expect(after.connections).toEqual(start.connections);
  expect(Math.abs(((await receiverSnr(page)) as number) - snr0)).toBeLessThan(1);
});
