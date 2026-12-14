import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { addPartByDrag, benchPoint, centre, layCable, mouseDrag, openOpenBench, receiverSnr, station } from '../utils/bench-build-helpers';

/**
 * Open bench (PDKW4) with more than one way to wire it: a second dongle (MCX), a BNC whip, an N-jack Yagi and a
 * finite box of adapters. Two receive paths with different adapters each receive; a pairing with no adapter left
 * is refused with the missing part named; the authored jumper and a built cable come off three ways, and undo
 * puts them back; the Labels switch hides part names and cable tags.
 */
test.use({ viewport: { width: 1366, height: 768 } });

type Probe = { __srExperimentProbe: { manager: () => any } };

const act = (page: Page, a: object): Promise<{ ok: boolean; refusal?: string; message: string; data?: Record<string, unknown> }> =>
  page.evaluate((a) => {
    const r = (globalThis as unknown as Probe).__srExperimentProbe.manager().act(a);
    return { ok: r.ok, refusal: r.refusal, message: r.message, data: r.data };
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

/** The middle of a cable on screen: where its tag's string is tied */
async function cableMid(page: Page, coaxId: string): Promise<{ x: number; y: number }> {
  return page.evaluate((id) => {
    const line = document.querySelector(`[data-tag="${id}"] .bench-tag-string`) as SVGLineElement | null;
    if (!line) throw new Error(`no tag on ${id}`);
    const ctm = line.getScreenCTM();
    if (!ctm) throw new Error('no CTM');
    const p = new DOMPoint(line.x1.baseVal.value, line.y1.baseVal.value).matrixTransform(ctm);
    return { x: p.x, y: p.y };
  }, coaxId);
}

async function undo(page: Page): Promise<void> {
  await page.locator('.ham-bench-svg').focus();
  await page.keyboard.press('Control+z');
}

const JUMPER_CONNS = ['sdr-adapter.b~sdr-coax.a', 'sdr-coax.b~sdr-ant.in'];
/** The middle of a cable tag's paper (the group's box also holds the string) */
async function tagPaper(page: Page, coaxId: string): Promise<{ x: number; y: number }> {
  const b = await page.locator(`[data-testid="ham-bench-tag-${coaxId}"] .bench-tag-paper`).boundingBox();
  if (!b) throw new Error(`no tag for ${coaxId}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

const hasJumper = async (page: Page): Promise<boolean> => {
  const c = (await station(page)).connections;
  return JUMPER_CONNS.every((x) => c.some((y) => y === x || y === x.split('~').reverse().join('~')));
};

test('two receive paths with different adapters, and a pairing with no adapter left is refused', async ({ page }) => {
  await openOpenBench(page);
  // Path 1, as authored: dongle SMA jack -> SMA to SO-239 adapter -> jumper -> vertical
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // Path 2: the second dongle (MCX jack) through MCX-to-SMA and SMA-to-BNC adapters to the BNC whip, USB in the laptop
  const dongle = await addPartByDrag(page, 'dongle-mcx', await benchPoint(page, 0.25, 0.5));
  const mcxSma = await addPartByDrag(page, 'mcx-sma', await benchPoint(page, 0.4, 0.55));
  const smaBnc = await addPartByDrag(page, 'sma-bnc', await benchPoint(page, 0.55, 0.55));
  const whip = await addPartByDrag(page, 'whip', await benchPoint(page, 0.7, 0.45));
  // A UHF-plug cable from a vertical to the whip's BNC plug would need a UHF jack to BNC jack barrel: none on the
  // shelf, so dragging between them is refused and the missing part is named
  const vert = await addPartByDrag(page, 'vertical', await benchPoint(page, 0.85, 0.3));
  await mouseDrag(page, await centre(page, `ham-port-${vert}-in`), await centre(page, `ham-port-${whip}-in`));
  await expect(page.getByTestId('ham-bench-live')).toContainText(/BNC/u);
  expect((await station(page)).devices.filter((d) => d.kind === 'coax').map((d) => d.id)).toEqual(['sdr-coax']);
  const refused = await act(page, { type: 'build.cable', a: { deviceId: vert, portId: 'in' }, b: { deviceId: whip, portId: 'in' }, withAdapters: true });
  expect(refused.refusal).toBe('no-adapter-stock');
  expect(refused.message).toMatch(/none left on the shelf/u);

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

  // The SDR program lists both receivers and switches between them
  await page.getByTestId('ham-bench-dev-laptop').dblclick();
  await page.getByRole('button', { name: 'Open SkyWatcher SDR' }).click();
  const pick = page.getByTestId('ham-sdr-app-device');
  await expect(pick).toBeVisible({ timeout: 15000 });
  await expect(pick.locator('option')).toHaveCount(2);
  await pick.selectOption(dongle);
  await expect(page.getByTestId(`ham-sdr-${dongle}-freq`)).toBeVisible();
  await page.keyboard.press('Escape');
});

test('take the authored jumper and a built cable away three ways, undo each, and switch labels off', async ({ page }) => {
  await openOpenBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // 1. Select the jumper by clicking its wire, then the "Coil up" chip
  await page.mouse.click(...(Object.values(await cableMid(page, 'sdr-coax')) as [number, number]));
  await expect(page.getByTestId('ham-bench-putaway')).toBeVisible();
  await page.getByTestId('ham-bench-putaway').click();
  await expect.poll(() => stowed(page)).toEqual(['sdr-coax']);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeNull();
  if ((await page.getByTestId('ham-bench-drawer-handle').getAttribute('aria-expanded')) !== 'true') await page.getByTestId('ham-bench-drawer-handle').click();
  await expect(page.locator('[data-part="stowed:sdr-coax"]')).toHaveCount(1);
  await undo(page);
  await expect.poll(() => hasJumper(page)).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // 2. Focus its tag and press Delete
  await page.getByTestId('ham-bench-tag-sdr-coax').focus();
  await page.keyboard.press('Delete');
  await expect.poll(() => stowed(page)).toEqual(['sdr-coax']);
  await undo(page);
  await expect.poll(() => hasJumper(page)).toBe(true);

  // 3. Drag its tag onto the shelf
  const drawer = await page.getByTestId('ham-bench-drawer').boundingBox();
  if (!drawer) throw new Error('drawer not drawn');
  await mouseDrag(page, await tagPaper(page, 'sdr-coax'), { x: drawer.x + drawer.width * 0.75, y: drawer.y + drawer.height / 2 });
  await expect.poll(() => stowed(page)).toEqual(['sdr-coax']);
  await undo(page);
  await expect.poll(() => hasJumper(page)).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // A built cable: unplug the jumper from the adapter and lay a new one from the adapter to a second vertical
  const ant = await addPartByDrag(page, 'vertical', await benchPoint(page, 0.45, 0.45));
  await mouseDrag(page, await centre(page, 'ham-port-sdr-coax-a'), await benchPoint(page, 0.3, 0.62));
  const coax = await layCable(page, `ham-port-${ant}-in`, 'ham-port-sdr-adapter-b');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  // Undo lays the cable again under a new id, so find it by kind: the one coax that is not the authored jumper
  const builtId = async (): Promise<string | undefined> => (await station(page)).devices.find((d) => d.kind === 'coax' && d.id !== 'sdr-coax')?.id;
  const built = async (): Promise<boolean> => !!(await builtId());
  expect(await builtId()).toBe(coax);
  // 1. Click the wire, Delete (focus stays on the page)
  await page.mouse.click(...(Object.values(await cableMid(page, (await builtId()) ?? '')) as [number, number]));
  await page.keyboard.press('Delete');
  await expect.poll(built).toBe(false);
  await undo(page);
  await expect.poll(built).toBe(true);
  // 2. Click the wire, then the chip
  await page.mouse.click(...(Object.values(await cableMid(page, (await builtId()) ?? '')) as [number, number]));
  await page.getByTestId('ham-bench-putaway').click();
  await expect.poll(built).toBe(false);
  await undo(page);
  await expect.poll(built).toBe(true);
  // 3. Drag its tag to the shelf
  await mouseDrag(page, await tagPaper(page, (await builtId()) ?? ''), { x: drawer.x + drawer.width * 0.75, y: drawer.y + drawer.height / 2 });
  await expect.poll(built).toBe(false);
  await undo(page);
  await expect.poll(built).toBe(true);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();

  // A part: select the antenna and put it away; it comes off its cable first
  // Click the body below its feed point (the port sits over the middle of the art)
  const antBox = await page.locator(`[data-testid="ham-bench-dev-${ant}"] .bd-art, [data-testid="ham-bench-dev-${ant}"] image`).first().boundingBox();
  if (!antBox) throw new Error('antenna art not drawn');
  await page.mouse.click(antBox.x + antBox.width / 2, antBox.y + antBox.height * 0.85);
  await page.getByTestId('ham-bench-putaway').click();
  await expect.poll(async () => (await station(page)).devices.some((d) => d.id === ant)).toBe(false);
  await undo(page);
  // Undo takes a fresh one off the shelf (a new id) and plugs it back onto the same cable
  await expect.poll(async () => (await station(page)).devices.filter((d) => d.kind === 'antenna').length).toBe(2);
  await expect
    .poll(async () => {
      const id = await builtId();
      return (await station(page)).connections.filter((c) => !!id && c.includes(id)).length;
    })
    .toBe(2);

  // Labels off: part names and tags hidden until hovered
  await page.getByTestId('ham-bench-labels').click();
  await expect(page.locator('.ham-bench-svg')).toHaveClass(/labels-off/u);
  await expect(page.locator('[data-testid="ham-bench-dev-laptop"] .bd-label')).toHaveCSS('opacity', '0');
  await page.getByTestId('ham-bench-labels').click();
  await expect(page.locator('[data-testid="ham-bench-dev-laptop"] .bd-label')).toHaveCSS('opacity', '1');
});
