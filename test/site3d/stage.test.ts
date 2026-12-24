import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneStage, type StageScene } from '../../src/site3d/interaction/stage';

const scene = (): StageScene<null> => ({
  canvas: document.createElement('canvas'),
  setState: () => 'none',
  resize: () => undefined,
  draw: () => undefined,
  look: () => undefined,
  areas: () => new Map(),
  pointsOf: () => [],
  highlight: () => undefined,
  dispose: vi.fn(),
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebGL2RenderingContext', class {});
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

describe('SceneStage loading', () => {
  it('starts again after a failed first load, once', async () => {
    const good = scene();
    const open = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(good);
    const stage = new SceneStage<string, null>({ open });
    stage.load('shack', null);
    await flush();
    expect(stage.failedOn('shack')).toBe(true);
    stage.load('shack', null);
    stage.load('shack', null);
    await flush();
    expect(open).toHaveBeenCalledTimes(2);
    expect(stage.isReady('shack')).toBe(true);
  });

  it('is not finished by the answer of an abandoned attempt at the same site', async () => {
    const late = scene();
    let answer: (s: StageScene<null>) => void = () => undefined;
    const open = vi
      .fn()
      .mockReturnValueOnce(new Promise((done) => (answer = done)))
      .mockReturnValue(new Promise(() => undefined));
    const stage = new SceneStage<string, null>({ open });
    stage.load('a', null);
    stage.load('b', null);
    stage.load('a', null);
    answer(late);
    await flush();
    expect(late.dispose).toHaveBeenCalled();
    expect(stage.isLoading('a')).toBe(true);
  });

  it('frees a scene that nobody attached to', async () => {
    const made = scene();
    const stage = new SceneStage<string, null>({ open: async () => made });
    stage.load('shack', null);
    await flush();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(made.dispose).toHaveBeenCalled();
    expect(stage.isReady('shack')).toBe(false);
  });
});
