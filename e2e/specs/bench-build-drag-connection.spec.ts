import { expect, test } from '../fixtures/test-fixtures';
import { addPartByDrag, benchPoint, centre, mouseDrag, openOpenBench, receiverSnr, station, unplugJumperFromAdapter } from '../utils/bench-build-helpers';

/**
 * Open bench (PDKW4): dragging from the new antenna's connector to the SMA adapter lays a coax between them.
 * While dragging, the connectors it can reach glow and the one under the pointer snaps.
 */
test.use({ viewport: { width: 1366, height: 768 } });

test('dragging from the antenna to the adapter lays a cable and the receiver hears the bulletin through it', async ({ page }) => {
  await openOpenBench(page);
  const ant = await addPartByDrag(page, 'vertical', await benchPoint(page, 0.45, 0.45));
  await unplugJumperFromAdapter(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeNull();

  // Mid-drag: compatible connectors glow, the adapter snaps, a rubber-band wire follows the pointer
  const from = await centre(page, `ham-port-${ant}-in`);
  const to = await centre(page, 'ham-port-sdr-adapter-b');
  const before = new Set((await station(page)).devices.map((d) => d.id));
  await mouseDrag(page, from, to, async () => {
    expect(await page.locator('.bench-port.is-target').count()).toBeGreaterThan(0);
    await expect(page.getByTestId('ham-port-sdr-adapter-b')).toHaveClass(/is-snap/u);
    await expect(page.locator('.bench-drag-wire')).toHaveCount(1);
  });
  let coax = '';
  await expect
    .poll(async () => {
      coax = (await station(page)).devices.find((d) => d.kind === 'coax' && !before.has(d.id))?.id ?? '';

      return coax;
    })
    .not.toBe('');

  const s = await station(page);
  expect(s.connections).toContain(`${coax}.a~${ant}.in`);
  expect(s.connections).toContain(`${coax}.b~sdr-adapter.b`);
  await expect(page.getByTestId(`ham-bench-tag-${coax}`)).toContainText('RG-58, 1 m');
  await expect(page.getByTestId('ham-bench-live')).toContainText('Cable laid');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});

test('click-click still works: click the antenna connector, then the adapter', async ({ page }) => {
  await openOpenBench(page);
  const ant = await addPartByDrag(page, 'vertical', await benchPoint(page, 0.45, 0.45));
  await unplugJumperFromAdapter(page);
  await page.getByTestId(`ham-port-${ant}-in`).click();
  await expect(page.getByTestId(`ham-port-${ant}-in`)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('ham-port-sdr-adapter-b').click();
  await expect.poll(async () => (await station(page)).connections.some((c) => c.endsWith('~sdr-adapter.b'))).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});
