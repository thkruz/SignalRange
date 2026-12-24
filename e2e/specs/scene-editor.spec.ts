import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 900 } });

/** The bench and the yard of Campaign 3 and the camp of Campaign 6: a part to move, by how much, m, and the mission that has it */
const SCENES: readonly { id: string; part: string; file: string; axis: 'x' | 'z'; by: number; look: string; view?: string }[] = [
  { id: 'ham-shack', part: 'sdr-dongle', file: 'src/campaigns/ham-sdr/site3d/shack.layout.json', axis: 'x', by: 0.08, look: 'bench' },
  { id: 'ham-yard', part: 'chair', file: 'src/campaigns/ham-sdr/site3d/yard.layout.json', axis: 'x', by: 0.4, look: 'yard' },
  { id: 'ham-shack', part: 'equipment-mob-radio', file: 'src/campaigns/ham-sdr/site3d/shack.layout.json', axis: 'x', by: 0.14, look: 'bench', view: 'ham-tech-s07' },
  { id: 'ham-yard', part: 'tripod', file: 'src/campaigns/ham-sdr/site3d/yard.layout.json', axis: 'x', by: 0.5, look: 'yard', view: 'ham-tech-s11' },
  { id: 'c6-camp', part: 'generator', file: 'src/campaigns/frontline/site3d/camp.layout.json', axis: 'x', by: 0.5, look: 'outside' },
  { id: 'c6-camp', part: 'vsat-modem', file: 'src/campaigns/frontline/site3d/camp.layout.json', axis: 'z', by: 0.1, look: 'inside' },
];

let trial: ChildProcess | undefined;
test.afterEach(() => {
  trial?.kill();
  trial = undefined;
});

/** The built copy on its own port, which saves into the given folder instead of the repository */
const trialServer = (repo: string): Promise<string> =>
  new Promise((resolve, reject) => {
    trial = spawn(process.execPath, ['scripts/e2e/serve-dist.mjs', '--port', '0', '--save-layouts', repo], { stdio: ['ignore', 'pipe', 'inherit'] });
    trial.once('exit', (code) => reject(new Error(`the trial server ended with ${code}`)));
    trial.stdout?.on('data', (chunk) => {
      const url = /http:\/\/127\.0\.0\.1:\d+/u.exec(String(chunk))?.[0];
      if (url) resolve(url);
    });
  });

for (const { id, part, file, axis, by, look, view } of SCENES) {
  test(`${id}: ${part} is moved, put back and saved`, async ({ page }, info) => {
    test.setTimeout(180_000);
    test.skip(!process.env.E2E_STATIC, 'needs the built copy');
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      (window as unknown as { DEVELOPER_MODE: boolean }).DEVELOPER_MODE = true;
    });
    const before = readFileSync(file, 'utf8');
    const copy = info.outputPath('repo', file);
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, before);
    // The server takes only a folder with the stations in it for a repository
    mkdirSync(info.outputPath('repo/src/site3d/layout'), { recursive: true });
    await page.goto(`${await trialServer(info.outputPath('repo'))}/level-editor/${id}`);
    const hasGpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
    test.skip(!hasGpu, 'no hardware 3D here');
    const editor = page.locator('.level-editor');
    const button = (name: string) => editor.getByRole('button', { name, exact: true });
    const itemAt = () => page.evaluate((p) => window.levelEditor?.layout.items.find((i) => i.part === p)?.at, part);
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await expect(editor).toHaveAttribute('data-ready', 'true', { timeout: 120_000 });
    await expect(button('Cables')).toBeHidden();
    // Each thing of the camp is there once: what adds, copies or takes away is not offered
    await expect(button('Paste')).toHaveCount(id === 'c6-camp' ? 0 : 1);
    const views = editor.getByRole('combobox', { name: 'Show' });
    await expect(views).toHaveCount(id === 'c6-camp' ? 0 : 1);
    if (view) await views.selectOption(view);
    await editor.getByRole('combobox', { name: 'Go to' }).selectOption(look);
    await page.waitForTimeout(1200);
    await shot('1-open');

    // Saved without a change: the same file
    await button('Save').click();
    await expect(editor.locator('.level-editor-status')).toContainText(/saved|written|no change/iu, { timeout: 60_000 });
    expect(readFileSync(copy, 'utf8')).toBe(before);

    // The part under the pointer is the one that is picked
    const point = await page.evaluate((p) => window.levelEditor?.screenOfPart(p), part);
    const canvas = await page.locator('.level-editor-canvas').boundingBox();
    await page.mouse.click((canvas?.x ?? 0) + (point?.x ?? 0), (canvas?.y ?? 0) + (point?.y ?? 0));
    const field = editor.getByLabel(axis, { exact: true });
    await expect(field).toBeVisible();
    if (id === 'c6-camp') {
      for (const name of ['Delete', 'Copy', 'Cut', 'Duplicate']) await expect(button(name)).toHaveCount(0);
      await expect(editor.getByLabel('Replace with')).toHaveCount(0);
    }
    const was = (await itemAt()) ?? [0, 0, 0];
    const k = axis === 'x' ? 0 : 2;
    await field.fill((was[k] + by).toFixed(3));
    await field.press('Enter');
    await expect.poll(async () => (await itemAt())?.[k]).toBeCloseTo(was[k] + by, 3);
    await button('Undo').click();
    await expect.poll(itemAt).toEqual(was);
    await button('Redo').click();
    await expect.poll(async () => (await itemAt())?.[k]).toBeCloseTo(was[k] + by, 3);
    await page.waitForTimeout(500);
    await shot('2-moved');
    await button('Save').click();
    await expect.poll(() => readFileSync(copy, 'utf8') === before, { timeout: 60_000 }).toBe(false);
    const saved = readFileSync(copy, 'utf8');
    expect(saved.split('\n').filter((line, i) => line !== before.split('\n')[i])).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}
