import type { ClipboardPage } from '@app/pages/mission-control/tabs/clipboard/clipboard-shell';
import { boardPlace } from '@app/site3d/held/held-board';
import { quadMatrix, quadSize } from '@app/site3d/held/quad';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const game = vi.hoisted(() => ({ isImmersive: true, has3d: true, scene: {}, key: 'camp', takes: 0 }));
vi.mock('@app/scenario-manager', () => ({ ScenarioManager: { getInstance: () => ({ settings: { isFieldImmersive: game.isImmersive } }) } }));
vi.mock('@app/campaigns/frontline/site3d/site3d-stage', () => ({
  Site3dStage: { getInstance: () => ({ studio: () => (game.has3d ? { key: game.key, scene: game.scene } : null) }) },
}));
vi.mock('@app/site3d/held/board-picture', () => ({
  BoardPhotographer: class {
    take() {
      game.takes++;
      const corners = [
        [0, 0],
        [400, 0],
        [400, 600],
        [0, 600],
      ];
      return { canvas: document.createElement('canvas'), board: corners, sheet: corners, paper: '#fff' };
    }
    dispose(): void {}
  },
}));
vi.mock('@app/pages/mission-control/tabs/clipboard/clipboard-cover', () => ({
  ClipboardCover: class {
    element = Object.assign(document.createElement('section'), { className: 'cover', innerHTML: '<button class="fold">Task</button>' });
    refresh(): void {}
    dispose(): void {
      this.element.remove();
    }
  },
}));

import { HeldClipboard } from '@app/pages/mission-control/tabs/clipboard/held-clipboard';

const pages: ClipboardPage[] = [
  { id: 'cover', label: 'Cover sheet', open: () => undefined },
  { id: 'field-handover', label: 'Handover form', open: () => undefined },
];
const told: (string | null)[] = [];
const listen = (e: Event): number => told.push((e as CustomEvent<{ item: string | null }>).detail.item);
const ask = (item = 'clipboard'): boolean => document.dispatchEvent(new CustomEvent('field:open', { detail: { item } }));
const press = (key: string, on: Element = document.body): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  on.dispatchEvent(e);

  return e;
};
const board = (): HTMLElement | null => document.querySelector('[data-held="clipboard"]');

describe('the clipboard held in the scene', () => {
  beforeEach(() => {
    Object.assign(game, { isImmersive: true, has3d: true, scene: {}, key: 'camp', takes: 0 });
    told.length = 0;
    document.addEventListener('field:held', listen);
    document.body.innerHTML =
      '<main><button id="scene"></button><div id="tab"><div id="site-handover-panel" role="tabpanel" hidden><input id="figure"></div><p id="after"></p></div></main>';
    HeldClipboard.install(() => HeldClipboard.get()?.pickUp(pages));
  });
  afterEach(() => {
    HeldClipboard.dispose();
    document.removeEventListener('field:held', listen);
  });

  it('reuses the board but keeps sheets live and renews the photo for new light or a new scene', async () => {
    for (const [key, count] of [
      ['camp', 1],
      ['camp', 1],
      ['outside', 2],
      ['camp', 2],
      ['camp', 3],
    ] as const) {
      if (count === 3) game.scene = {};
      game.key = key;
      ask();
      await vi.waitFor(() => expect(board()?.querySelector('canvas')).toBeTruthy());
      expect(game.takes).toBe(count);
      press('Escape');
    }
  });

  it('comes on field:open, and goes on C, Escape or a second field:open', () => {
    ask('notebook');
    expect(board()).toBeNull();
    for (const away of [() => press('c'), () => press('Escape'), ask]) {
      ask();
      expect(board()?.getAttribute('role')).toBe('dialog');
      away();
      expect(board()).toBeNull();
    }
    expect(told).toEqual(['clipboard', null, 'clipboard', null, 'clipboard', null]);
    expect(press('Escape').defaultPrevented).toBe(false);
  });

  it('keeps C for typing in a field, while Escape still puts it down', () => {
    ask();
    HeldClipboard.get()?.showSheet('field-handover');
    const figure = document.querySelector<HTMLInputElement>('#figure')!;
    figure.focus();
    expect(press('c', figure).defaultPrevented).toBe(false);
    expect(board()).not.toBeNull();
    expect(press('Escape', figure).defaultPrevented).toBe(true);
    expect(board()).toBeNull();
  });

  it('shows the live form and puts the same node back with what was written', () => {
    const panel = document.querySelector('#site-handover-panel')!;
    const figure = document.querySelector<HTMLInputElement>('#figure')!;
    expect(HeldClipboard.get()?.showSheet('field-handover')).toBe(true);
    expect(board()?.contains(panel)).toBe(true);
    figure.value = '42';
    press('Escape');
    expect(document.querySelector('#tab')?.firstElementChild).toBe(panel);
    ask();
    // Picked up again at the sheet it was left on
    expect(board()?.contains(panel)).toBe(true);
    expect(document.querySelectorAll('#figure')).toHaveLength(1);
    expect(figure.value).toBe('42');
  });

  it('keeps the task sheet and its scroll place', () => {
    ask();
    const cover = board()!.querySelector('.cover')!;
    cover.parentElement!.scrollTop = 120;
    board()!.querySelector<HTMLButtonElement>('[data-field-object="field-handover"]')!.click();
    expect(cover.parentElement!.hidden).toBe(true);
    press('Escape');
    ask();
    board()!.querySelector<HTMLButtonElement>('[data-field-clipboard="cover"]')!.click();
    expect(board()!.querySelector('.cover')).toBe(cover);
    expect(cover.parentElement!.scrollTop).toBe(120);
  });

  it('leaves Escape to the notebook held beside it, and says it is still up after that', async () => {
    ask();
    document.dispatchEvent(new CustomEvent('field:held', { detail: { item: 'notebook' } }));
    expect(press('Escape').defaultPrevented).toBe(false);
    document.dispatchEvent(new CustomEvent('field:held', { detail: { item: null } }));
    await Promise.resolve();
    expect(told.at(-1)).toBe('clipboard');
    press('Escape');
    expect(board()).toBeNull();
  });

  it('returns the focus, and gives up a removed form without a trace', () => {
    document.querySelector<HTMLElement>('#scene')!.focus();
    HeldClipboard.get()?.showSheet('field-handover');
    document.querySelector('#tab')!.remove();
    document.querySelector<HTMLElement>('#figure')!.focus();
    press('Escape');
    expect(document.activeElement?.id).toBe('scene');
    expect(document.querySelector('#site-handover-panel')).toBeNull();
  });

  it('is not there without a 3D scene, nor in any other mission', () => {
    game.has3d = false;
    expect(HeldClipboard.get()?.pickUp(pages)).toBe(false);
    game.isImmersive = false;
    HeldClipboard.install(() => undefined);
    expect(HeldClipboard.get()).toBeNull();
  });
});

describe('laying a sheet over the paper', () => {
  it('puts the four corners of the element on the four corners of the picture', () => {
    const quad = [
      [210, 90],
      [820, 110],
      [800, 940],
      [190, 900],
    ] as const;
    const [w, h] = quadSize(quad);
    const m = quadMatrix(w, h, quad).slice(9, -1).split(',').map(Number);
    for (const [i, [x, y]] of [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ].entries()) {
      const k = m[3] * x + m[7] * y + m[15];
      expect((m[0] * x + m[4] * y + m[12]) / k).toBeCloseTo(quad[i][0], 2);
      expect((m[1] * x + m[5] * y + m[13]) / k).toBeCloseTo(quad[i][1], 2);
    }
  });

  it('never covers more than 45 percent of the screen, and stays right of its middle', () => {
    for (const [w, h] of [
      [1920, 1080],
      [1366, 768],
      [2560, 1080],
      [1280, 1024],
    ]) {
      const place = boardPlace(w, h);
      const left = place.left + place.height * 0.8 * 0.085;
      expect(w - left).toBeLessThan(w * 0.48);
      expect(w - 28 - left).toBeLessThanOrEqual(w * 0.451);
      expect(place.height).toBeLessThanOrEqual(h);
    }
  });
});
