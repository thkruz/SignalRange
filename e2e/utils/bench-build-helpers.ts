import { expect, type Page } from '@playwright/test';
import { benchReady, openProgram } from './bench3d-helpers';
import { dismissDialogIfPresent, waitForSimulationReady } from './simulation-helpers';

/** Experiment PDKW4: the HTQRV receive bench with bench building on (parts list, coax, cable types and lengths) */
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
  await openProgram(page);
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
  await expect(page.getByTestId('ham-build')).toBeVisible();
  await benchReady(page);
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
