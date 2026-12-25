import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { openOpenBench, receiverSnr, station } from '../utils/bench-build-helpers';
import { openProgram, openShelf, panelAction, partAction, press, reach, still, takeOut } from '../utils/bench3d-helpers';

/**
 * Open bench (PDKW4) on the 3D bench: parts come off the "Parts and cables" list, connectors are joined by pressing one
 * and then the other, a cable's type and length are set in the list, and Coil up, Put away and Undo work.
 * BENCH_SHOTS=<dir> saves pictures of the added adapters and second receiver.
 */
test.use({ viewport: { width: 1366, height: 768 } });
test.describe.configure({ timeout: 240000 });

type Probe = { __srExperimentProbe: { manager: () => any } };

const act = (page: Page, a: object): Promise<{ ok: boolean; refusal?: string; message: string }> =>
  page.evaluate((a) => {
    const r = (globalThis as unknown as Probe).__srExperimentProbe.manager().act(a);

    return { ok: r.ok, refusal: r.refusal, message: r.message };
  }, a);

const snrOn = (page: Page, id: string): Promise<number | null> =>
  page.evaluate((id) => {
    const rx = (globalThis as unknown as Probe).__srExperimentProbe
      .manager()
      .liveReception(id)
      .find((r: any) => r.emitterId === 'pine-ridge-bulletin');

    return rx && rx.snrDb > -100 ? rx.snrDb : null;
  }, id);

const stowed = (page: Page): Promise<string[]> => page.evaluate(() => (globalThis as unknown as Probe).__srExperimentProbe.manager().stowed());
const coaxIds = async (page: Page): Promise<string[]> => (await station(page)).devices.filter((d) => d.kind === 'coax').map((d) => d.id);

const JUMPER_CONNS = ['sdr-adapter.b~sdr-coax.a', 'sdr-coax.b~sdr-ant.in'];
const hasJumper = async (page: Page): Promise<boolean> => {
  const c = (await station(page)).connections;

  return JUMPER_CONNS.every((x) => c.some((y) => y === x || y === x.split('~').reverse().join('~')));
};

/** The panel's Unplug on whatever sits in the adapter; an undone or laid cable gets a new connection id */
async function unplugAtAdapter(page: Page): Promise<void> {
  const id = await page.evaluate(() => (globalThis as unknown as Probe).__srExperimentProbe.manager().connectionAt('sdr-adapter', 'b').id as string);
  // The test id is a slug of the connection id, so find the part by the id itself
  const testId = await page.locator(`[data-conn="${id}"]`).getAttribute('data-testid');
  await partAction(page, testId ?? '', 'Unplug');
}

/** Unplug the jumper at the adapter and lay a new cable from an added vertical to the adapter */
async function layFromVertical(page: Page): Promise<{ ant: string; coax: string }> {
  const ant = await takeOut(page, 'vertical');
  await unplugAtAdapter(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeNull();
  const before = new Set(await coaxIds(page));
  await press(page, `ham-port-${ant}-in`);
  await press(page, 'ham-port-sdr-adapter-b');
  await expect(page.getByTestId('ham-bench-live')).toContainText('Cable laid');
  let coax = '';
  await expect
    .poll(async () => {
      coax = (await coaxIds(page)).find((id) => !before.has(id)) ?? '';

      return coax;
    })
    .not.toBe('');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  return { ant, coax };
}

test('a vertical and a Yagi come off the parts list by keyboard, and nothing is wired to them', async ({ page }) => {
  await openOpenBench(page);
  const start = await station(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  const snr0 = (await receiverSnr(page)) as number;

  const vertical = await takeOut(page, 'vertical');
  await expect(page.getByTestId('ham-bench-live')).toContainText('Added Second vertical antenna');
  await reach(page, `ham-bench-dev-${vertical}`);
  await expect(page.getByTestId('ham-bench-part-vertical')).toBeDisabled();
  await expect(page.getByTestId('ham-bench-part-vertical').locator('xpath=..')).toContainText('0 left');

  await takeOut(page, 'yagi');
  await expect(page.getByTestId('ham-bench-live')).toContainText('Added Dual-band Yagi');

  const after = await station(page);
  expect(after.devices.filter((d) => d.kind === 'antenna')).toHaveLength(3);
  expect(after.devices.length).toBe(start.devices.length + 2);
  expect(after.connections).toEqual(start.connections);
  expect(Math.abs(((await receiverSnr(page)) as number) - snr0)).toBeLessThan(1);
});

test('two receive paths with different adapters, and a pairing with no adapter left is refused', async ({ page }) => {
  await openOpenBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // Path 2: the second dongle (MCX jack) through MCX-to-SMA and SMA-to-BNC adapters to the BNC whip, USB in the laptop
  const dongle = await takeOut(page, 'dongle-mcx');
  const mcxSma = await takeOut(page, 'mcx-sma');
  const smaBnc = await takeOut(page, 'sma-bnc');
  const whip = await takeOut(page, 'whip');
  // A UHF-plug cable from a vertical to the whip's BNC plug would need a barrel that is not on the shelf
  const vert = await takeOut(page, 'vertical');
  await press(page, `ham-port-${vert}-in`);
  await press(page, `ham-port-${whip}-in`);
  await expect(page.getByTestId('ham-bench-live')).toContainText(/BNC/u);
  expect(await coaxIds(page)).toEqual(['sdr-coax']);
  const refused = await act(page, { type: 'build.cable', a: { deviceId: vert, portId: 'in' }, b: { deviceId: whip, portId: 'in' }, withAdapters: true });
  expect(refused.refusal).toBe('no-adapter-stock');
  expect(refused.message).toMatch(/none left on the shelf/u);
  await page.keyboard.press('Escape');

  for (const [a, b] of [
    [`${dongle}.ant`, `${mcxSma}.a`],
    [`${mcxSma}.b`, `${smaBnc}.a`],
    [`${smaBnc}.b`, `${whip}.in`],
    [`${dongle}.usb`, 'laptop.usb2'],
  ]) {
    const [ad, ap] = a.split('.');
    const [bd, bp] = b.split('.');
    expect((await act(page, { type: 'connect', a: { deviceId: ad, portId: ap }, b: { deviceId: bd, portId: bp } })).ok).toBe(true);
  }
  await expect.poll(() => snrOn(page, dongle), { timeout: 15000 }).not.toBeNull();
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  const shots = process.env.BENCH_SHOTS;
  if (shots) {
    await page.getByTestId('ham-build').locator('summary').click();
    await reach(page, `ham-bench-dev-${dongle}`);
    await still(page);
    await page.screenshot({ path: `${shots}/adapters-and-second-dongle.png` });
  }

  // The SDR program lists both receivers and switches between them
  await openProgram(page);
  const pick = page.getByTestId('ham-sdr-app-device');
  await expect(pick).toBeVisible({ timeout: 15000 });
  await expect(pick.locator('option')).toHaveCount(2);
  await pick.selectOption(dongle);
  await expect(page.getByTestId(`ham-sdr-${dongle}-freq`)).toBeVisible();
});

test('a cable laid by keyboard, its type and length set in the list, its loose end plugged back', async ({ page }) => {
  await openOpenBench(page);
  const { ant, coax } = await layFromVertical(page);
  const coaxOf = async () => (await station(page)).devices.find((d) => d.id === coax)?.coax;
  expect((await coaxOf())?.lengthM).toBe(3);
  await page.waitForTimeout(1500);
  const snr3m = (await receiverSnr(page)) as number;

  await openShelf(page);
  const length = page.getByTestId(`ham-bench-tag-len-${coax}`);
  await length.fill('60');
  await length.press('Enter');
  await expect.poll(async () => (await coaxOf())?.lengthM).toBe(60);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeLessThan(snr3m - 3);
  await page.getByTestId(`ham-bench-tag-type-${coax}`).selectOption('lmr400');
  await expect.poll(async () => (await coaxOf())?.type).toBe('lmr400');

  // "Change type or length" on the cable itself opens the list at its fields
  await page.getByTestId('ham-build').locator('summary').click();
  await press(page, `ham-bench-dev-${coax}`);
  await panelAction(page, 'Change type or length');
  await expect(page.getByTestId(`ham-bench-tag-type-${coax}`)).toBeFocused();
  await page.getByTestId('ham-build').locator('summary').click();

  // Unplug it at the adapter: nothing is heard; plug the loose end back and the bulletin is there again
  await unplugAtAdapter(page);
  await expect.poll(async () => (await station(page)).connections.some((c) => c.includes('sdr-adapter.b'))).toBe(false);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeNull();
  expect((await station(page)).connections.some((c) => c.includes(`${ant}.in`))).toBe(true);
  const looseEnd = (await station(page)).connections.some((c) => c.includes(`${coax}.a`)) ? 'b' : 'a';
  await press(page, `ham-port-${coax}-${looseEnd}`);
  await press(page, 'ham-port-sdr-adapter-b');
  await expect.poll(async () => (await station(page)).connections.some((c) => c.includes('sdr-adapter.b') && c.includes(`${coax}.${looseEnd}`))).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
});

test('coil up and put away by keyboard, and Undo brings each one back', async ({ page }) => {
  await openOpenBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  const undo = async (): Promise<void> => {
    await openShelf(page);
    await page.getByTestId('ham-build-undo').focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('ham-build').locator('summary').click();
  };

  // The authored jumper
  await partAction(page, 'ham-bench-dev-sdr-coax', 'Coil up');
  await expect.poll(() => stowed(page)).toEqual(['sdr-coax']);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeNull();
  await openShelf(page);
  await expect(page.getByTestId('ham-bench-part-stowed:sdr-coax')).toHaveCount(1);
  await undo();
  await expect.poll(() => hasJumper(page)).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // A built cable
  const { ant, coax } = await layFromVertical(page);
  const builtId = async (): Promise<string | undefined> => (await coaxIds(page)).find((id) => id !== 'sdr-coax');
  await partAction(page, `ham-bench-dev-${coax}`, 'Coil up');
  await expect.poll(builtId).toBeUndefined();
  await undo();
  await expect.poll(builtId).toBeDefined();
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // A part: it comes off its cable, and Undo plugs a fresh one back onto it
  await openShelf(page);
  await page.getByTestId(`ham-build-away-${ant}`).focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await station(page)).devices.some((d) => d.id === ant)).toBe(false);
  await expect(page.getByTestId(`ham-bench-dev-${ant}`)).toHaveCount(0);
  await undo();
  await expect.poll(async () => (await station(page)).devices.filter((d) => d.kind === 'antenna').length).toBe(2);
  await expect
    .poll(async () => {
      const id = await builtId();

      return (await station(page)).connections.filter((c) => !!id && c.includes(id)).length;
    })
    .toBe(2);
});
