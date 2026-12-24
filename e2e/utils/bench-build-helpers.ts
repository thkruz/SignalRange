import { expect, type Page } from '@playwright/test';
import { dismissDialogIfPresent, waitForSimulationReady } from './simulation-helpers';

/** Experiment PDKW4: the HTQRV receive bench with bench building on (parts drawer, coax, cable tags) */
export const OPEN_BENCH_CODE = 'PDKW4';

/** The sandbox's SDR program with its receiver stopped: the specs of the engine's own controls start from there. */
export async function openStoppedSandboxSdr(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto('/campaigns/ham-sdr/scenarios/ham-sdr-sandbox');
  await waitForSimulationReady(page);
  await dismissDialogIfPresent(page);
  await page.getByTestId('ham-bench-dev-laptop').dispatchEvent('dblclick');
  await page.getByTestId('ham-open-sdr').click();
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await page.getByTestId('ham-engine-stop').click();
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
}

export async function openOpenBench(page: Page): Promise<void> {
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill(OPEN_BENCH_CODE);
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(page.getByTestId('ham-bench-dev-laptop')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('ham-bench-drawer-handle')).toBeVisible();
}

export interface StationView {
  devices: { id: string; kind: string; coax?: { type: string; lengthM: number } }[];
  connections: string[];
}

/** Station state through the development probe */
export const station = (page: Page): Promise<StationView> =>
  page.evaluate(() => {
    const probe = (globalThis as unknown as { __srExperimentProbe: { manager: () => any } }).__srExperimentProbe;
    const m = probe.manager();

    return {
      devices: m
        .devices()
        .map((d: any) => ({ id: d.id, kind: d.kind, ...(d.coax ? { coax: { type: d.coax.type, lengthM: Math.round(d.coax.lengthFt * 0.3048 * 10) / 10 } } : {}) })),
      connections: m.connections().map((c: any) => `${c.a.deviceId}.${c.a.portId}~${c.b.deviceId}.${c.b.portId}`),
    };
  });

/** The receiver's live SNR for the bulletin (null when nothing reaches it) */
export const receiverSnr = (page: Page): Promise<number | null> =>
  page.evaluate(() => {
    const probe = (globalThis as unknown as { __srExperimentProbe: { manager: () => any } }).__srExperimentProbe;
    const rx = probe.manager().liveReception('sdr')[0];

    return rx && rx.snrDb > -100 ? rx.snrDb : null;
  });

export async function centre(page: Page, testId: string): Promise<{ x: number; y: number }> {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId} is not drawn`);

  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** A real mouse drag in small steps; `during` runs with the button still held over the target */
export async function mouseDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, during?: () => Promise<void>): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 6, { steps: 2 });
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  if (during) await during();
  await page.mouse.up();
}

/** An empty spot on the bench, a fraction of the way across and down the drawing */
export async function benchPoint(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const b = await page.locator('.ham-bench-svg').boundingBox();
  if (!b) throw new Error('bench not drawn');

  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}

/** Open the drawer and drag a part onto the bench; returns the new device id */
export async function addPartByDrag(page: Page, partId: string, to: { x: number; y: number }): Promise<string> {
  const before = new Set((await station(page)).devices.map((d) => d.id));
  if ((await page.getByTestId('ham-bench-drawer-handle').getAttribute('aria-expanded')) !== 'true') await page.getByTestId('ham-bench-drawer-handle').click();
  await mouseDrag(page, await centre(page, `ham-bench-part-${partId}`), to);
  let id = '';
  await expect
    .poll(async () => {
      id = (await station(page)).devices.find((d) => !before.has(d.id))?.id ?? '';

      return id;
    })
    .not.toBe('');

  return id;
}

/** Unplug the authored jumper from the SMA adapter by dragging its plug onto empty bench */
export async function unplugJumperFromAdapter(page: Page): Promise<void> {
  await mouseDrag(page, await centre(page, 'ham-port-sdr-coax-a'), await benchPoint(page, 0.3, 0.62));
  await expect.poll(async () => (await station(page)).connections.some((c) => c.includes('sdr-adapter.b'))).toBe(false);
}

/** Drag from one connector to another to lay a cable; returns the new coax id */
export async function layCable(page: Page, fromPort: string, toPort: string): Promise<string> {
  const before = new Set((await station(page)).devices.map((d) => d.id));
  await mouseDrag(page, await centre(page, fromPort), await centre(page, toPort));
  let id = '';
  await expect
    .poll(async () => {
      id = (await station(page)).devices.find((d) => d.kind === 'coax' && !before.has(d.id))?.id ?? '';

      return id;
    })
    .not.toBe('');

  return id;
}
