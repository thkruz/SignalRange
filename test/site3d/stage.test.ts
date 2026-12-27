import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { displayPreferences } from '../../src/game-menu/display-preferences';
import type { Pose } from '../../src/site3d/interaction/camera';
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

describe('SceneStage picture quality', () => {
  it('asks less of a slow computer, and takes over the setting while nothing moves', async () => {
    localStorage.clear();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => frames.splice(0));
    const made = Object.assign(scene(), { setQuality: vi.fn(), draw: vi.fn() });
    const host = document.createElement('div');
    document.body.append(host);
    vi.spyOn(host, 'clientWidth', 'get').mockReturnValue(1440);
    vi.spyOn(host, 'clientHeight', 'get').mockReturnValue(831);
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1440, 831));
    Object.assign(host, { checkVisibility: () => true });
    let isOutside = true;
    const stage = new SceneStage<string, null>({ open: async () => made, isIndoors: () => !isOutside });
    const pose = { from: [0, 1, 0], to: [0, 1, -1], yaw: 0, pitch: 0, fov: 50 } as unknown as Pose;
    stage.load('camp', null);
    stage.attach({ host, moved: () => undefined });
    stage.goTo(pose, true);
    await flush();
    expect(made.setQuality).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 1, contactShading: true, glow: true }));
    let now = 0;
    const run = (count: number, ms: number): void => {
      for (let i = 0; i < count; i++) for (const f of frames.splice(0)) f((now += ms));
    };
    // Outside a still place moves at half rate, which is no reason to give anything up
    run(400, 16);
    expect(made.setQuality).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 40; i++) {
      stage.goTo(pose, true);
      run(1, 50);
    }
    expect(made.draw).toHaveBeenCalled();
    expect(made.setQuality).toHaveBeenLastCalledWith(expect.objectContaining({ contactShading: false, glow: false }));
    isOutside = false;
    run(200, 16);
    displayPreferences.set({ graphics: 'potato' });
    made.draw.mockClear();
    run(3, 16);
    expect(made.setQuality).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 0.5, edges: 2, extras: false }));
    expect(made.draw).toHaveBeenCalled();
    displayPreferences.set({ graphics: 'auto' });
  });
});

describe('SceneStage with a limit of 30 pictures a second', () => {
  it('draws the first picture, also after it was out of view, and then keeps to the limit', async () => {
    displayPreferences.set({ frameLimit: 30 });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => frames.splice(0));
    const made = Object.assign(scene(), { draw: vi.fn() });
    const host = document.createElement('div');
    const width = vi.spyOn(host, 'clientWidth', 'get').mockReturnValue(1440);
    vi.spyOn(host, 'clientHeight', 'get').mockReturnValue(831);
    const stage = new SceneStage<string, null>({ open: async () => made, isIndoors: () => false });
    const pose = { from: [0, 1, 0], to: [0, 1, -1], yaw: 0, pitch: 0, fov: 50 } as unknown as Pose;
    stage.load('camp', null);
    stage.attach({ host, moved: () => undefined });
    stage.goTo(pose, true);
    await flush();
    let now = 1000;
    const drawn = (count: number): number => {
      made.draw.mockClear();
      for (let i = 0; i < count; i++) {
        stage.goTo(pose, true);
        for (const f of frames.splice(0)) f((now += 1000 / 60));
      }

      return made.draw.mock.calls.length;
    };
    expect(drawn(1)).toBe(1);
    expect(drawn(60)).toBe(30);
    width.mockReturnValue(0);
    expect(drawn(5)).toBe(0);
    width.mockReturnValue(1440);
    expect(drawn(1)).toBe(1);
    displayPreferences.set({ frameLimit: 'screen' });
  });
});

describe('SceneStage finding what is in front', () => {
  it('goes on drawing while the graphics card works on the answer, and drops an answer from before a turn', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => frames.splice(0));
    const answers: Array<{ done: () => void; fail: () => void }> = [];
    const look = vi.fn(() => new Promise<void>((done, fail) => answers.push({ done, fail })));
    const made = Object.assign(scene(), { look, draw: vi.fn() });
    const host = document.createElement('div');
    vi.spyOn(host, 'clientWidth', 'get').mockReturnValue(1440);
    vi.spyOn(host, 'clientHeight', 'get').mockReturnValue(831);
    const stage = new SceneStage<string, null>({ open: async () => made, isIndoors: () => false });
    stage.load('camp', null);
    const moved = vi.fn();
    stage.attach({ host, moved });
    stage.goTo({ from: [0, 1, 0], to: [0, 1, -1], yaw: 0, pitch: 0, fov: 50 } as unknown as Pose, true);
    await flush();
    const run = (count: number): void => {
      for (let i = 0; i < count; i++) {
        vi.advanceTimersByTime(40);
        for (const f of frames.splice(0)) f(performance.now());
      }
    };
    const sight = (): unknown => stage.parts.sight?.();
    run(5);
    expect(look).toHaveBeenCalledTimes(1);
    expect(made.draw.mock.calls.length).toBeGreaterThan(3);
    expect(stage.isBusy()).toBe(true);
    stage.drag(0.1, 0);
    answers[0].done();
    await flush();
    expect(sight()).toBeNull();
    run(5);
    expect(look).toHaveBeenCalledTimes(2);
    answers[1].fail();
    await flush();
    expect(stage.isBusy()).toBe(true);
    run(30);
    expect(look).toHaveBeenCalledTimes(3);
    answers[2].done();
    await flush();
    expect(sight()).not.toBeNull();
    expect(stage.isBusy()).toBe(false);
  });

  it('looks once, not twice, when the head turns away from the last look', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => frames.splice(0));
    const answers: Array<() => void> = [];
    const look = vi.fn(() => new Promise<void>((done) => answers.push(done)));
    const made = Object.assign(scene(), { look, seen: () => null });
    const host = document.createElement('div');
    vi.spyOn(host, 'clientWidth', 'get').mockReturnValue(1440);
    vi.spyOn(host, 'clientHeight', 'get').mockReturnValue(831);
    const stage = new SceneStage<string, null>({ open: async () => made, isIndoors: () => false });
    stage.load('camp', null);
    stage.attach({ host, moved: () => undefined });
    stage.useSteer(() => true);
    stage.goTo({ from: [0, 1, 0], to: [0, 1, -1], yaw: 0, pitch: 0, fov: 50 } as unknown as Pose, true);
    await flush();
    const run = (count: number): void => {
      for (let i = 0; i < count; i++) {
        vi.advanceTimersByTime(20);
        for (const f of frames.splice(0)) f(performance.now());
        stage.aim();
      }
    };
    run(20);
    answers.shift()?.();
    await flush();
    run(20);
    look.mockClear();
    stage.look(1.5, 0);
    run(3);
    expect(look).toHaveBeenCalledTimes(1);
    // Slow answer: the dot still has none, and asks again and again
    run(1);
    vi.advanceTimersByTime(20);
    answers.shift()?.();
    await flush();
    for (const f of frames.splice(0)) f(performance.now());
    expect(look).toHaveBeenCalledTimes(1);
  });
});
