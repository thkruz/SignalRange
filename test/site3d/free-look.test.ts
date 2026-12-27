import { afterEach, describe, expect, it, vi } from 'vitest';
import { dragToLook } from '../../src/site3d/interaction/drag';
import { FreeLook } from '../../src/site3d/interaction/free-look';
import { litThings } from '../../src/site3d/interaction/highlight';
import { approach, Steer, softStop } from '../../src/site3d/interaction/steer';

const run = (fps: number, ms: number): number => {
  const steer = new Steer();
  steer.push([0.5, 0]);
  for (let i = 0; i < Math.round((ms * fps) / 1000); i++) steer.step(1000 / fps);

  return steer.shown[0];
};

describe('smoothing', () => {
  it('shows the same at 30 and 144 frames a second', () => {
    expect(run(30, 100)).toBeCloseTo(run(150, 100), 6);
    expect(run(144, 1000 / 12)).toBeCloseTo(run(60, 1000 / 12), 6);
  });

  it('does nine tenths of a turn in 80 ms and never passes the goal', () => {
    expect(run(1000, 80)).toBeCloseTo(0.45, 3);
    let v = 0;
    for (let i = 0; i < 100; i++) {
      const next = approach(v, 1, 50, 35);
      expect(next).toBeGreaterThanOrEqual(v);
      expect(next).toBeLessThanOrEqual(1);
      v = next;
    }
  });

  it('stops softly at the limit, glides a little, and comes back without a dead way', () => {
    expect(softStop(0.1, 0.6)).toBe(0.1);
    expect(softStop(9, 0.6)).toBeLessThanOrEqual(0.6);
    const steer = new Steer();
    for (let i = 0; i < 40; i++) {
      steer.push([0.1, 0], [0.6, 0.3]);
      steer.step(16);
    }
    expect(steer.shown[0]).toBeLessThanOrEqual(0.6);
    const far = steer.shown[0];
    steer.push([-0.4, 0], [0.6, 0.3]);
    for (let i = 0; i < 20; i++) steer.step(16);
    expect(steer.shown[0]).toBeLessThan(far - 0.05);
    steer.reset();
    steer.push([0.2, 0], [0.6, 0.3]);
    steer.step(16);
    const atRelease = steer.shown[0];
    steer.release([0.6, 0.3]);
    steer.step(16);
    expect(steer.shown[0]).toBeGreaterThan(atRelease);
    for (let i = 0; i < 100; i++) steer.step(16);
    expect(steer.isMoving).toBe(false);
    expect(steer.shown[0]).toBeLessThanOrEqual(0.6);
  });

  it('keeps the head within its limits up and down, and cuts with reduced motion', () => {
    const steer = new Steer();
    steer.push([7, 9], undefined, [-1, 0.5]);
    steer.step(16, true);
    expect(steer.shown).toEqual([7, 0.5]);
  });
});

const pointer = (type: string, x: number, buttons = 1): MouseEvent => new MouseEvent(type, { clientX: x, clientY: 0, buttons, bubbles: true, cancelable: true });

describe('click against drag', () => {
  const setup = (isSmooth: boolean) => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'clientWidth', { value: 100 });
    Object.defineProperty(el, 'clientHeight', { value: 100 });
    el.setPointerCapture = () => undefined;
    const stage = { drag: vi.fn(), settle: vi.fn(), isSmooth };
    const clicked = vi.fn();
    el.addEventListener('click', clicked);
    dragToLook(el, stage, () => true);

    return { el, stage, clicked };
  };

  it('a press that does not move is a click', () => {
    const { el, stage, clicked } = setup(true);
    for (const ev of [pointer('pointerdown', 10), pointer('pointermove', 13), pointer('pointerup', 13, 0), pointer('click', 13, 0)]) el.dispatchEvent(ev);
    expect(stage.drag).not.toHaveBeenCalled();
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('a drag starts without a jump and is no click', () => {
    const { el, stage, clicked } = setup(true);
    for (const x of [13, 17, 19]) el.dispatchEvent(x === 13 ? pointer('pointerdown', 10) : pointer('pointermove', x));
    el.dispatchEvent(pointer('click', 19, 0));
    expect(stage.drag).toHaveBeenCalledTimes(1);
    expect(stage.drag.mock.calls[0][0]).toBeCloseTo(0.02);
    expect(clicked).not.toHaveBeenCalled();
  });

  it('stays as it was for a stage that is not smooth', () => {
    const { el, stage } = setup(false);
    el.dispatchEvent(pointer('pointerdown', 10));
    el.dispatchEvent(pointer('pointermove', 17));
    expect(stage.drag.mock.calls[0][0]).toBeCloseTo(0.07);
  });
});

describe('free look', () => {
  let locked: Element | null = null;
  let look: FreeLook | null = null;
  const change = (el: Element | null): void => {
    locked = el;
    document.dispatchEvent(new Event('pointerlockchange'));
  };
  const setup = () => {
    const el = document.createElement('div');
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => locked });
    document.exitPointerLock = vi.fn(() => change(null));
    el.requestPointerLock = vi.fn(async () => undefined);
    const turn = vi.fn();
    const changed = vi.fn();
    look = new FreeLook({ el, turn, changed, settings: () => ({ speed: 2, isInverted: true }) });

    return { el, turn, changed, look };
  };
  const mouse = (x: number, y: number): void => {
    const ev = new MouseEvent('mousemove');
    Object.defineProperties(ev, { movementX: { value: x }, movementY: { value: y } });
    document.dispatchEvent(ev);
  };

  afterEach(() => {
    look?.dispose();
    locked = null;
  });

  it('turns only while it has the cursor, with the speed and the way round of the settings', () => {
    const { el, turn, look } = setup();
    mouse(10, 10);
    expect(turn).not.toHaveBeenCalled();
    look.enter();
    change(el);
    mouse(10, 10);
    expect(turn.mock.calls[0][0]).toBeLessThan(0);
    expect(turn.mock.calls[0][1]).toBeGreaterThan(0);
    mouse(900, 0);
    expect(turn).toHaveBeenCalledTimes(1);
  });

  it('losing the cursor leaves nothing stuck: the next click takes it again', () => {
    const { el, changed, look } = setup();
    look.enter();
    change(el);
    change(null);
    expect(changed).toHaveBeenLastCalledWith(false);
    expect(look.isOn).toBe(false);
    expect(look.isWaiting).toBe(false);
    look.enter();
    expect(el.requestPointerLock).toHaveBeenCalledTimes(2);
  });

  it('a refusal of the browser does not block the next try', async () => {
    const { el, look } = setup();
    el.requestPointerLock = vi.fn(() => Promise.reject(new Error('too soon')));
    look.enter();
    await Promise.resolve();
    await Promise.resolve();
    look.enter();
    expect(el.requestPointerLock).toHaveBeenCalledTimes(2);
  });

  it('goes on after a menu, but not when the player asked for the cursor', () => {
    const { el, look } = setup();
    look.enter();
    change(el);
    look.pause();
    expect(look.isWaiting).toBe(true);
    look.resume();
    expect(el.requestPointerLock).toHaveBeenCalledTimes(2);
    change(el);
    look.leave();
    look.resume();
    expect(el.requestPointerLock).toHaveBeenCalledTimes(2);
  });
});

describe('what is lit', () => {
  const none = { isLocked: false, underDot: null, underCursor: null, focused: null, isShowingAll: false, inView: ['a', 'b', 'c'] };

  it('follows the dot, the cursor, then the focus', () => {
    expect(litThings({ ...none, isLocked: true, underDot: 'a', underCursor: 'b' })).toEqual({ main: 'a', all: ['a'] });
    expect(litThings({ ...none, underDot: 'a', underCursor: 'b', focused: 'c' }).main).toBe('b');
    expect(litThings({ ...none, focused: 'c' }).main).toBe('c');
    expect(litThings(none).all).toEqual([]);
  });

  it('shows everything in view while Tab is held, the main one first and once', () => {
    expect(litThings({ ...none, underCursor: 'b', isShowingAll: true })).toEqual({ main: 'b', all: ['b', 'a', 'c'] });
  });
});
