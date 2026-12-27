import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const withExtensions = (names: readonly string[] | null): void => {
  const gl = names && { getExtension: (name: string) => (names.includes(name) ? { loseContext: vi.fn() } : null) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as never);
};

describe('the time a 3D scene may load', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['is longer where shaders are built one by one', '', ['WEBGL_lose_context'], 180_000],
    ['is longer in WebKit', 'Apple Computer, Inc.', ['KHR_parallel_shader_compile'], 180_000],
    ['is the usual time in Chromium', 'Google Inc.', ['KHR_parallel_shader_compile'], 60_000],
    ['is the usual time without WebGL', 'Google Inc.', null, 60_000],
  ] as const)('%s', async (_, vendor, names, limit) => {
    vi.spyOn(navigator, 'vendor', 'get').mockReturnValue(vendor);
    withExtensions(names);
    const { loadLimitMs } = await import('@app/graphics/load-limit');
    expect(loadLimitMs(60_000)).toBe(limit);
  });
});
