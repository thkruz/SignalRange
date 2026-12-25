import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectionKeyboard, updateSelectionDetail, updateSelectionList } from '../../src/pages/selection-browser';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('selection browser', () => {
  it('retains keyboard focus and scroll when progress replaces the list', () => {
    document.body.innerHTML = '<div class="selection-list"><button class="selection-item" data-selection-id="two">Two</button></div>';
    const list = document.querySelector<HTMLElement>('.selection-list')!;
    list.querySelector('button')!.focus();
    list.scrollTop = 120;
    updateSelectionList(list, '<button class="selection-item" data-selection-id="two">Two completed</button>');
    expect((document.activeElement as HTMLElement).dataset.selectionId).toBe('two');
    expect(list.scrollTop).toBe(120);
  });

  it('keeps the decoded artwork when the launch controls change after loading', () => {
    document.body.innerHTML = '<section id="detail"><img src="/art.jpg"><div class="selection-briefing">Brief</div><button class="launch">Start</button></section>';
    const detail = document.querySelector<HTMLElement>('#detail')!;
    const image = detail.querySelector('img');
    detail.querySelector('button')!.focus();
    updateSelectionDetail(detail, '<img src="/art.jpg"><div class="selection-briefing">Brief</div><button class="launch">Continue</button>');
    expect(detail.querySelector('img')).toBe(image);
    expect(document.activeElement?.textContent).toBe('Continue');
  });

  it('arrow keys select the next row without invoking a launch action', () => {
    document.body.innerHTML = '<div class="selection-list"><button class="selection-item">One</button><button class="selection-item">Two</button></div>';
    const list = document.querySelector<HTMLElement>('.selection-list')!;
    const buttons = list.querySelectorAll('button');
    const select = vi.fn();
    buttons[1].addEventListener('click', select);
    list.addEventListener('keydown', selectionKeyboard);
    buttons[0].focus();
    buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(buttons[1]);
    expect(select).toHaveBeenCalledOnce();
  });
});

describe('Enter in the lists', () => {
  const enter = (id: string, repeat = false): boolean =>
    !document.getElementById(id)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }));
  const setUp = (buttons: string): ReturnType<typeof vi.fn> => {
    document.body.innerHTML = `<div class="selection-page"><div class="selection-list"><button id="a" class="selection-item" aria-pressed="true"></button>
      <button id="b" class="selection-item" aria-pressed="false"></button></div><section class="selection-detail">${buttons}</section></div>`;
    const opened = vi.fn();
    document.querySelector('.selection-page')!.addEventListener('keydown', (event) => selectionKeyboard(event as KeyboardEvent));
    document.querySelector('.selection-detail')!.addEventListener('click', (event) => opened((event.target as HTMLElement).className));
    return opened;
  };

  it.each(['selection-primary', 'btn-start', 'btn-continue', 'btn-play-again'])('opens the chosen row with %s', (name) => {
    const opened = setUp(`<button class="${name}"></button><button class="btn-start-fresh"></button>`);
    expect(enter('a')).toBe(true);
    expect(opened).toHaveBeenCalledExactlyOnceWith(name);
  });

  it('only chooses a row that is not chosen, and does not repeat', () => {
    const opened = setUp('<button class="btn-start"></button>');
    expect(enter('b')).toBe(false);
    expect(enter('a', true)).toBe(false);
    expect(opened).not.toHaveBeenCalled();
  });

  it('does not open a locked one', () => {
    const opened = setUp('<button class="selection-primary" disabled></button>');
    expect(enter('a')).toBe(false);
    expect(opened).not.toHaveBeenCalled();
  });
});
