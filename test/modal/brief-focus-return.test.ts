import { DraggableHtmlBox } from '@app/modal/draggable-html-box';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('draggabilly', () => ({
  default: class {
    on(): void {}
  },
}));

describe('mission brief focus', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const setup = () => {
    document.body.innerHTML = '<div id="root"></div><div id="app-shell-page"></div><button id="opener">Brief</button><button id="other">Other</button>';
    const opener = document.getElementById('opener') as HTMLButtonElement;
    const box = new DraggableHtmlBox('Mission Brief', 'mission-brief', undefined, 'app-shell-page');
    opener.focus();
    box.open();
    return { opener, box };
  };

  it('returns to what opened it when the close button is used', () => {
    const { opener, box } = setup();
    const close = document.getElementById('draggable-html-box-mission-brief-close') as HTMLElement;
    close.tabIndex = 0;
    close.focus();
    close.click();
    expect(document.activeElement).toBe(opener);
    box.close();
  });

  it('leaves the focus alone when the player has moved on', () => {
    const { box } = setup();
    const other = document.getElementById('other') as HTMLButtonElement;
    other.focus();
    box.close();
    expect(document.activeElement).toBe(other);
  });
});
