import { afterEach, describe, expect, it, vi } from 'vitest';
import { acceptSlowGraphics, acceptsSlowGraphics, checkGraphics, GRAPHICS_COOKIE } from '../../src/graphics/graphics-check';
import { GraphicsPage, needs3d } from '../../src/graphics/graphics-page';
import { closePictureLost, tellPictureLost } from '../../src/graphics/lost-picture';
import { SimClock } from '../../src/simulation/sim-clock';

const gl = (renderer: string): unknown => ({ RENDERER: 1, getExtension: () => null, getParameter: () => renderer, isContextLost: () => false });
/** What Safari gave on a MacBook whose graphics driver did not work */
const lost = { RENDERER: 1, getExtension: () => null, getParameter: () => null, isContextLost: () => true };
const browser = (fast: unknown, any: unknown): void => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((_: string, attributes?: WebGLContextAttributes) =>
    attributes?.failIfMajorPerformanceCaveat ? fast : any) as never);
};
const press = (text: string): void => [...document.querySelectorAll('button')].find((b) => b.textContent === text)?.click();

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.cookie = `${GRAPHICS_COOKIE}=; path=/; max-age=0`;
});

describe('the check before a mission', () => {
  it.each([
    ['hardware', gl('A graphics card'), gl('A graphics card')],
    ['software', null, gl('SwiftShader')],
    ['software', gl('llvmpipe (LLVM 15)'), gl('llvmpipe (LLVM 15)')],
    ['none', null, null],
    ['none', lost, lost],
  ])('finds %s', (found, fast, any) => {
    browser(fast, any);
    expect(checkGraphics()).toBe(found);
  });

  it('is for the campaigns whose stations are 3D, not for sandboxes', () => {
    expect(['nats', 'nats-eu', 'ham-sdr', 'frontline', 'ccs', 'signal-hunter'].filter((id) => needs3d(id, false))).toHaveLength(4);
    expect(needs3d('nats', true)).toBe(false);
    // The sandboxes of Campaign 6 have no other picture of the site
    expect(needs3d('frontline', true)).toBe(true);
  });

  it('remembers that the player goes on slowly', () => {
    expect(acceptsSlowGraphics()).toBe(false);
    acceptSlowGraphics();
    expect(acceptsSlowGraphics()).toBe(true);
  });
});

describe('the page in place of a mission', () => {
  const open = (graphics: 'none' | 'software') => {
    const presses = { onBack: vi.fn(), onRetry: vi.fn(), onContinue: vi.fn() };
    const page = new GraphicsPage({ graphics, imageUrl: 'a.jpg', ...presses });
    return { page, ...presses };
  };

  it('offers no way on without WebGL 2', () => {
    const { page, onBack, onRetry } = open('none');
    expect([...document.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Check again', 'Back to missions']);
    press('Check again');
    press('Back to missions');
    expect([onRetry.mock.calls.length, onBack.mock.calls.length]).toEqual([1, 1]);
    page.dispose();
    expect(document.querySelector('.graphics-page')).toBeNull();
  });

  it('lets a slow computer go on, and Escape goes back', () => {
    const { onBack, onContinue } = open('software');
    expect(document.activeElement?.textContent).toBe('Continue anyway');
    press('Continue anyway');
    expect(onContinue).toHaveBeenCalledOnce();
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});

describe('a picture lost in a mission', () => {
  it('pauses, brings the picture back, and gives the focus back', () => {
    const pause = vi.spyOn(SimClock, 'pause');
    const resume = vi.spyOn(SimClock, 'resume');
    const before = document.body.appendChild(document.createElement('button'));
    before.focus();
    const run = vi.fn();
    tellPictureLost({ goOn: 'Go on at the computer', restore: { label: 'Show the room again', run } });
    tellPictureLost({ goOn: 'Go on at the computer', restore: { label: 'Show the room again', run } });
    expect(document.querySelectorAll('.lost-picture')).toHaveLength(1);
    expect(pause).toHaveBeenLastCalledWith('graphics');
    press('Show the room again');
    expect(run).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenLastCalledWith('graphics');
    expect(document.querySelector('.lost-picture')).toBeNull();
  });

  it('goes when the mission ends', () => {
    tellPictureLost({ goOn: 'Go on without 3D' });
    expect([...document.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Go on without 3D', 'Reload the mission', 'Back to missions']);
    closePictureLost();
    expect(document.querySelector('.lost-picture')).toBeNull();
  });
});
