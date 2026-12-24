import type { Device } from '@app/site3d/station/hints';
import { type CursorNeed, RoomLook } from '@app/site3d/station/room-look';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ prefs: { lookAround: 'free', lookSpeed: 1, invertLook: false } }));
vi.mock('@app/game-menu/display-preferences', () => ({ displayPreferences: settings, prefersReducedMotion: () => true }));

describe('RoomLook', () => {
  let el: HTMLElement;
  let look: RoomLook;
  let need: CursorNeed | null;
  let device: Device;
  let isReady: boolean;
  let locked: Element | null;
  const act = vi.fn();
  const turn = vi.fn();
  const lock = (to: Element | null): void => {
    locked = to;
    document.dispatchEvent(new Event('pointerlockchange'));
  };
  const key = (name: string, type = 'keydown'): KeyboardEvent => {
    const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    settings.prefs.lookAround = 'free';
    [need, device, isReady, locked] = [null, 'mouse', true, null];
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => locked });
    document.exitPointerLock = () => lock(null);
    HTMLElement.prototype.requestPointerLock = vi.fn(function (this: HTMLElement) {
      lock(this);
      return Promise.resolve();
    });
    el = document.body.appendChild(document.createElement('section'));
    look = new RoomLook({ el, isReady: () => isReady, need: () => need, device: () => device, pitch: () => 0, turn, act, changed: vi.fn() });
  });

  afterEach(() => {
    look.dispose();
    el.remove();
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as Partial<HTMLElement>).requestPointerLock;
  });

  it('has the mouse as soon as the player stands in the room', () => {
    isReady = false;
    look.tick(16);
    expect(look.isOn).toBe(false);
    isReady = true;
    look.tick(16);
    expect(look.isOn).toBe(true);
    expect(look.state).toBe('on');
  });

  it('frees the mouse for a window and takes it back when the window closes', () => {
    look.tick(16);
    need = { key: 'window', isHard: true };
    look.tick(16);
    expect(look.isOn).toBe(false);
    expect(look.state).toBeUndefined();
    need = null;
    look.tick(16);
    expect(look.isOn).toBe(true);
  });

  it('waits for a click after Escape, and Escape does nothing else', () => {
    const later = vi.fn();
    document.addEventListener('keydown', later);
    look.tick(16);
    expect(key('Escape').defaultPrevented).toBe(true);
    look.tick(16);
    expect(look.state).toBe('off');
    expect(later).not.toHaveBeenCalled();
    look.press();
    expect(look.isOn).toBe(true);
    document.removeEventListener('keydown', later);
  });

  it('does not ask again while the browser is still freeing the mouse', () => {
    look.tick(16);
    look.want();
    document.exitPointerLock = () => {
      locked = null;
    };
    key('Escape');
    look.tick(16);
    expect(HTMLElement.prototype.requestPointerLock).toHaveBeenCalledTimes(1);
    expect(look.isOn).toBe(false);
  });

  it('swallows the Escape that comes just after the browser freed the mouse, and not a later one', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    look.tick(16);
    lock(null);
    expect(key('Escape').defaultPrevented).toBe(true);
    now.mockReturnValue(2000);
    expect(key('Escape').defaultPrevented).toBe(false);
    now.mockRestore();
  });

  it('asks again only after another click or key when the browser says no', () => {
    const ask = vi.fn(() => Promise.resolve(document.dispatchEvent(new Event('pointerlockerror'))).then(() => undefined));
    HTMLElement.prototype.requestPointerLock = ask;
    look.tick(16);
    look.tick(16);
    expect(ask).toHaveBeenCalledTimes(1);
    look.want();
    look.tick(16);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('looks past an open question after a click on the view, until something else opens', () => {
    need = { key: 'question', isHard: false };
    look.tick(16);
    expect(look.isOn).toBe(false);
    look.press();
    expect(look.isOn).toBe(true);
    need = { key: 'paper', isHard: false };
    look.tick(16);
    expect(look.isOn).toBe(false);
  });

  it('does not take the mouse close to a unit', () => {
    need = { key: 'unit', isHard: true };
    look.press();
    expect(look.isOn).toBe(false);
  });

  it('leaves the mouse alone with the drag setting, a finger or a gamepad', () => {
    settings.prefs.lookAround = 'drag';
    look.press();
    expect([look.canLook, look.isOn]).toEqual([false, false]);
    settings.prefs.lookAround = 'free';
    device = 'touch';
    look.press();
    expect([look.canLook, look.isOn]).toEqual([false, false]);
    device = 'pad';
    look.press();
    expect([look.canLook, look.isOn]).toEqual([false, false]);
  });

  it('turns the head, uses what the dot is on, and shows everything while Tab is held', () => {
    look.tick(16);
    const move = new MouseEvent('mousemove');
    Object.defineProperties(move, { movementX: { value: 100 }, movementY: { value: 0 } });
    document.dispatchEvent(move);
    look.tick(16);
    expect(turn.mock.calls[0][0]).toBeCloseTo(-0.21);
    el.click();
    expect(act).toHaveBeenCalledTimes(1);
    expect(key('Tab').defaultPrevented).toBe(true);
    expect(look.isAll).toBe(true);
    key('Tab', 'keyup');
    expect(look.isAll).toBe(false);
    look.press();
    key('Escape');
    expect(key('Tab').defaultPrevented).toBe(false);
  });
});
