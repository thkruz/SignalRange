/**
 * @file isolate.test - A test run of the level editor leaves everything that is saved as it was
 */
import { describe, expect, it, vi } from 'vitest';
import { isolate, testRun } from '../../../src/site3d/play/isolate';

/** A window of its own with the storage, cookie and requests that the game uses */
function page() {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const win = frame.contentWindow as Window & typeof globalThis;
  const sent = vi.fn(() => Promise.resolve(new Response('ok')));
  Object.assign(win, { fetch: sent, Request });
  win.localStorage.setItem('progress', 'real');
  win.localStorage.setItem('sb-project-auth-token', 'secret');
  win.document.cookie = 'sr_auth_session=secret';
  win.document.cookie = 'sr_analytics_consent=granted';

  return { win, sent, real: win.localStorage };
}

describe('the isolation of a test run', () => {
  it('does nothing in a page that the editor did not open', () => {
    expect(testRun).toBeUndefined();
  });

  it('reads the saved progress and writes to a copy', () => {
    const { win, real } = page();
    isolate(win);
    expect(win.localStorage.getItem('progress')).toBe('real');
    win.localStorage.setItem('progress', 'played');
    win.localStorage.setItem('badge', 'new');
    expect(win.localStorage.getItem('progress')).toBe('played');
    win.localStorage.clear();
    expect(win.localStorage.length).toBe(0);
    expect(real.getItem('progress')).toBe('real');
    expect(real.getItem('badge')).toBeNull();
  });

  it('knows no account and allows no statistics', () => {
    const { win } = page();
    isolate(win);
    expect(win.localStorage.getItem('sb-project-auth-token')).toBeNull();
    expect(win.document.cookie).not.toContain('sr_auth_session');
    expect(win.document.cookie).toContain('sr_analytics_consent=denied');
    expect(win.BroadcastChannel).toBeUndefined();
  });

  it('keeps a cookie that the game sets to itself', () => {
    const { win } = page();
    isolate(win);
    win.document.cookie = 'test_run=1; path=/';
    expect(win.document.cookie).toContain('test_run=1');
    expect(document.cookie).not.toContain('test_run');
  });

  it('sends reads and no writes', async () => {
    const { win, sent } = page();
    isolate(win);
    await win.fetch('/rooms.json');
    expect(sent).toHaveBeenCalledTimes(1);
    for (const method of ['POST', 'put', 'PATCH', 'DELETE']) {
      await expect(win.fetch('/progress', { method })).rejects.toThrow('saves nothing');
    }
    await expect(win.fetch(new Request('http://localhost/progress', { method: 'POST' }))).rejects.toThrow('saves nothing');
    expect(sent).toHaveBeenCalledTimes(1);
    expect(win.navigator.sendBeacon('/statistics', 'x')).toBe(false);
  });
});
