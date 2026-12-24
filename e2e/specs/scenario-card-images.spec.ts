import { expect, type Page, test } from '@playwright/test';

/** No campaign or mission card may 404 or fall back to the placeholder (#210). */

// Sandbox-only campaign for v2.1.0; its cards are not drawn yet (scripts/lib/asset-refs.mjs)
const NO_CARDS_YET = ['range-watch'];

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort();
  });
});

async function expectRealCard(page: Page, image: string, what: string): Promise<void> {
  const art = page.locator(image);
  // The outgoing picture stays on top until the crossfade ends
  await expect(art, what).toHaveCount(1);
  await expect.poll(() => art.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: what }).toBe(true);
  expect(await art.getAttribute('src'), what).toContain('/assets/campaigns/');
}

test('every campaign and mission shows its own card picture', async ({ page }) => {
  test.setTimeout(240_000);
  const failed: string[] = [];
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (!path.includes('placeholder') && !path.startsWith('/assets/campaigns/')) return;
    if (NO_CARDS_YET.some((id) => path.includes(`/${id}/`))) return;
    if (path.includes('placeholder') || response.status() >= 400) failed.push(`${response.status()} ${path}`);
  });

  await page.goto('/');
  const campaigns = page.locator('.campaign-card[data-campaign-id]');
  await expect(campaigns.first()).toBeVisible();
  const ids = (await campaigns.evaluateAll((cards) => cards.map((card) => card.getAttribute('data-campaign-id') as string))).filter((id) => !NO_CARDS_YET.includes(id));
  expect(ids.length).toBeGreaterThan(3);

  for (const id of ids) {
    await page.locator(`.campaign-card[data-campaign-id="${id}"]`).click();
    await expectRealCard(page, '#campaign-detail .campaign-image img', id);
  }

  for (const id of ids) {
    await page.goto(`/campaigns/${id}`);
    const rows = page.locator('#scenario-selection-page .selection-item');
    await expect(rows.first()).toBeAttached();
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      // Rows of a closed phase are hidden; the card still changes
      await rows.nth(i).dispatchEvent('click');
      await expect(rows.nth(i)).toHaveAttribute('aria-pressed', 'true');
      await expectRealCard(page, '#scenario-detail .scenario-image img', `${id} row ${i}`);
    }
  }

  expect(failed).toEqual([]);
});
