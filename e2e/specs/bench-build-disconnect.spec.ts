import { expect, test } from '../fixtures/test-fixtures';
import { addPartByDrag, benchPoint, centre, layCable, mouseDrag, openOpenBench, receiverSnr, station, unplugJumperFromAdapter } from '../utils/bench-build-helpers';

/**
 * Open bench (PDKW4): dragging a cable end off a connector leaves a loose end; dropping it on a connector mates it
 * again; Delete on the tag removes the cable; a part dragged back into the drawer is gone.
 */
test.use({ viewport: { width: 1366, height: 768 } });

test('unplug, re-mate, delete the cable and put the antenna back in the drawer', async ({ page }) => {
  await openOpenBench(page);
  const ant = await addPartByDrag(page, 'vertical', await benchPoint(page, 0.45, 0.45));
  await unplugJumperFromAdapter(page);
  const coax = await layCable(page, `ham-port-${ant}-in`, 'ham-port-sdr-adapter-b');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // Drag the cable's plug off the adapter: a loose end on the bench
  await mouseDrag(page, await centre(page, 'ham-port-sdr-adapter-b'), await benchPoint(page, 0.62, 0.5));
  await expect.poll(async () => (await station(page)).connections.some((c) => c.startsWith(`${coax}.b`))).toBe(false);
  await expect(page.getByTestId(`ham-bench-plug-${coax}-b`)).toBeVisible();
  await expect(page.getByTestId(`ham-bench-tag-${coax}`)).toContainText('loose end');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeNull();

  // Drop the loose plug on the adapter again
  await mouseDrag(page, await centre(page, `ham-bench-plug-${coax}-b`), await centre(page, 'ham-port-sdr-adapter-b'));
  await expect.poll(async () => (await station(page)).connections).toContain(`${coax}.b~sdr-adapter.b`);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // Delete on the tag takes the cable away
  await page.getByTestId(`ham-bench-tag-${coax}`).focus();
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await station(page)).devices.some((d) => d.id === coax)).toBe(false);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeNull();

  // The antenna goes back into the drawer
  const drawer = await page.getByTestId('ham-bench-drawer').boundingBox();
  if (!drawer) throw new Error('drawer not drawn');
  const body = await page.getByTestId(`ham-bench-dev-${ant}`).boundingBox();
  if (!body) throw new Error('antenna not drawn');
  await mouseDrag(page, { x: body.x + body.width / 2, y: body.y + 20 }, { x: drawer.x + drawer.width * 0.6, y: drawer.y + drawer.height / 2 });
  await expect.poll(async () => (await station(page)).devices.some((d) => d.id === ant)).toBe(false);
  await expect(page.getByTestId(`ham-bench-dev-${ant}`)).toHaveCount(0);
  await expect(page.getByTestId('ham-bench-part-vertical')).toHaveAttribute('aria-label', /1 left/u);
  // No built antenna is left, and nothing reaches the receiver
  expect((await station(page)).devices.filter((d) => d.kind === 'antenna').map((d) => d.id)).toEqual(['sdr-ant']);
  expect(await receiverSnr(page)).toBeNull();
});
