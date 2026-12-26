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
  vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Google Inc.'); // jsdom says Apple, which has three times the patience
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

  it('keeps a slow scene as long as it gets further', async () => {
    const made = scene();
    let step: (phase: string) => void = () => undefined;
    let done: (s: StageScene<null>) => void = () => undefined;
    const stage = new SceneStage<string, null>({
      open: (_site, _state, tell) => {
        step = tell;

        return new Promise((resolve) => (done = resolve));
      },
    });
    stage.load('shack', null);
    for (const phase of ['room', 'reflections', 'parts', 'shaders']) {
      await vi.advanceTimersByTimeAsync(40_000);
      step(phase);
    }
    done(made);
    await flush();
    expect(stage.isReady('shack')).toBe(true);
    expect(made.dispose).not.toHaveBeenCalled();
  });

  it('gives up on a scene that stands still, and says where', async () => {
    let step: (phase: string) => void = () => undefined;
    const stage = new SceneStage<string, null>({
      open: (_site, _state, tell) => {
        step = tell;

        return new Promise(() => undefined);
      },
    });
    stage.load('shack', null);
    await vi.advanceTimersByTimeAsync(30_000);
    step('parts');
    await vi.advanceTimersByTimeAsync(44_000);
    expect(stage.isLoading('shack')).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(stage.canRetry()).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('parts'));
  });

  it('is not stopped by the cleanup of the scene before it', async () => {
    const second = scene();
    let done: (s: StageScene<null>) => void = () => undefined;
    const open = vi
      .fn()
      .mockResolvedValueOnce(scene())
      .mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    const stage = new SceneStage<string, null>({ open });
    stage.load('bench a', null);
    await flush(); // nobody attached: it goes in a minute
    await vi.advanceTimersByTimeAsync(55_000);
    stage.load('bench b', null);
    await vi.advanceTimersByTimeAsync(10_000);
    done(second);
    await flush();
    expect(stage.isReady('bench b')).toBe(true);
    expect(second.dispose).not.toHaveBeenCalled();
  });
});
