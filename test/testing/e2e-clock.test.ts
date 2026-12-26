import type { Page } from '@playwright/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { advanceUntil, simAdvance } from '../../e2e/utils/test-clock';

function simulatedPage(results: number[]) {
  const requested: number[] = [];
  const waitForTimeout = vi.fn();
  const page = {
    evaluate: vi.fn(async (_: unknown, ms: number) => {
      requested.push(ms);
      return results.shift() ?? ms;
    }),
    waitForTimeout,
  } as unknown as Page;
  return { page, requested, waitForTimeout };
}

describe('campaign time driver', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('retries only the unconsumed part after a wall cap, without sleeping', async () => {
    const { page, requested, waitForTimeout } = simulatedPage([800, 150]);
    await simAdvance(page, 1000);
    expect(requested).toEqual([1000, 200, 50]);
    expect(waitForTimeout).not.toHaveBeenCalled();
  });

  it('checks at time zero and at the boundary without stepping beyond the budget', async () => {
    const { page, requested, waitForTimeout } = simulatedPage([]);
    await advanceUntil(page, async () => true);
    expect(requested).toEqual([]);
    await expect(advanceUntil(page, async () => false, { maxMs: 1200, stepMs: 500, message: 'lock' })).rejects.toThrow(/lock/u);
    expect(requested).toEqual([500, 500, 200]);
    expect(waitForTimeout).not.toHaveBeenCalled();
  });

  it('charges the steps actually run and checks for success between slices', async () => {
    const { page, requested } = simulatedPage([516, 484]);
    await advanceUntil(page, async () => requested.length === 2, { maxMs: 1000, stepMs: 500 });
    expect(requested).toEqual([500, 484]);
  });

  it('surfaces a missing hook, stalled simulation, invalid reading or engine fault', async () => {
    for (const value of [null, 0, Number.NaN, -1]) {
      const { page, waitForTimeout } = simulatedPage([]);
      vi.mocked(page.evaluate).mockResolvedValueOnce(value);
      await expect(simAdvance(page, 2000)).rejects.toThrow();
      expect(waitForTimeout).not.toHaveBeenCalled();
    }
    const { page } = simulatedPage([]);
    vi.mocked(page.evaluate).mockRejectedValueOnce(new Error('radio failed'));
    await expect(simAdvance(page, 2000)).rejects.toThrow('radio failed');
  });

  it('allows wall time only when explicitly requested', async () => {
    vi.stubEnv('SR_E2E_BURST', '0');
    const { page, requested, waitForTimeout } = simulatedPage([]);
    await simAdvance(page, 123);
    expect(waitForTimeout).toHaveBeenCalledWith(123);
    expect(requested).toEqual([]);
  });
});
