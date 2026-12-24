import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { revealActiveObjective, updateChecklistWithMotion } from '../../src/presentation/transitions';

const row = (id: string, state: string): string => `<li class="objective-item ${state}" data-objective-id="${id}"><div class="objective-header">${id}</div></li>`;
const list = (...rows: string[]): string => `<ul>${rows.join('')}</ul>`;

describe('checklist reveals the newly active objective', () => {
  let scrolled: string[];
  beforeEach(() => {
    scrolled = [];
    // jsdom has no layout; report every element as rendered
    Element.prototype.getClientRects = vi.fn(() => [{}] as unknown as DOMRectList);
    Element.prototype.scrollIntoView = vi.fn(function (this: HTMLElement) {
      scrolled.push(this.dataset.objectiveId ?? '');
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('scrolls the next active row into view when the active objective changes', () => {
    const box = document.createElement('div');
    updateChecklistWithMotion(box, list(row('a', 'active'), row('b', 'locked'), row('c', 'locked')));
    scrolled.length = 0;
    updateChecklistWithMotion(box, list(row('a', 'completed'), row('b', 'active'), row('c', 'locked')));
    expect(scrolled).toEqual(['b']);
  });

  it('leaves the scroll position alone on a refresh that changes nothing', () => {
    const box = document.createElement('div');
    updateChecklistWithMotion(box, list(row('a', 'active'), row('b', 'locked')));
    scrolled.length = 0;
    updateChecklistWithMotion(box, list(row('a', 'active'), row('b', 'locked')));
    expect(scrolled).toEqual([]);
  });

  it('defers the reveal while the checklist is hidden and applies it when it opens', () => {
    const box = document.createElement('div');
    updateChecklistWithMotion(box, list(row('a', 'active'), row('b', 'locked')));
    scrolled.length = 0;
    const rects = vi.spyOn(box, 'getClientRects').mockReturnValue([] as unknown as DOMRectList);
    updateChecklistWithMotion(box, list(row('a', 'completed'), row('b', 'active')));
    expect(scrolled).toEqual([]);
    rects.mockReturnValue([{}] as unknown as DOMRectList);
    revealActiveObjective(box);
    expect(scrolled).toEqual(['b']);
  });
});

describe('checklist keeps the current step in view', () => {
  const step = (rows: string, timer = '1:00'): string =>
    `<ul><li class="objective-item active" data-objective-id="a"><div class="objective-header">a ${timer}</div><ul class="conditions-list">${rows}</ul></li></ul>`;
  let blocks: string[];
  beforeEach(() => {
    blocks = [];
    Element.prototype.getClientRects = vi.fn(() => [{}] as unknown as DOMRectList);
    Element.prototype.scrollIntoView = vi.fn((options?: boolean | ScrollIntoViewOptions) => {
      blocks.push(String((options as ScrollIntoViewOptions).block));
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('scrolls again when the rows of the step change, not when its countdown does', () => {
    const box = document.createElement('div');
    updateChecklistWithMotion(box, step('<li>one</li>'));
    blocks.length = 0;
    updateChecklistWithMotion(box, step('<li>one</li>', '0:59'));
    expect(blocks).toEqual([]);
    updateChecklistWithMotion(box, step('<li>one</li><li>two</li>'));
    expect(blocks).toEqual(['nearest']);
  });

  it('brings the current step back when the checklist is opened again', () => {
    const box = document.createElement('div');
    updateChecklistWithMotion(box, step('<li>one</li>'));
    blocks.length = 0;
    revealActiveObjective(box);
    expect(blocks).toEqual(['nearest']);
  });

  it('shows the end of a step that is taller than the list', () => {
    const box = document.createElement('div');
    updateChecklistWithMotion(box, step('<li>one</li>'));
    blocks.length = 0;
    vi.spyOn(box, 'clientHeight', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(500);
    revealActiveObjective(box);
    expect(blocks).toEqual(['end']);
  });
});
