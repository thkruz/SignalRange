import { ObjectivesManager } from '@app/objectives';
import { ClipboardCover } from '@app/pages/mission-control/tabs/clipboard/clipboard-cover';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const row = (id: string, cls: string, next = '') =>
  `<div class="objective-item ${cls}" data-objective-id="${id}"><div class="objective-header">${id}</div>${next ? `<span class="condition-next">Next: ${next}</span>` : ''}</div>`;

describe('ClipboardCover Next-line scrolling', () => {
  let html = '';
  let scrolls = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    // A frame fires after the sheet is on screen, as in the browser
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      setTimeout(() => cb(0), 0);

      return 0;
    });
    scrolls = 0;
    Element.prototype.scrollIntoView = () => {
      scrolls++;
    };
    const fake = { syncCollapsedStatesFromDOM: () => undefined, generateHtmlChecklist: () => html };
    vi.spyOn(ObjectivesManager, 'getInstance').mockReturnValue(fake as unknown as ObjectivesManager);
    vi.spyOn(ObjectivesManager, 'registerOpenedBox').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('scrolls to a new Next line, but not when the player folds or unfolds a row', () => {
    html = row('a', 'completed collapsed') + row('b', 'active', 'Turn the knob');
    const cover = new ClipboardCover();
    document.body.append(cover.element);
    vi.advanceTimersByTime(1);
    expect(scrolls).toBe(1);
    // The player opens the completed row: the markup changes, the Next line does not
    html = row('a', 'completed') + row('b', 'active', 'Turn the knob');
    vi.advanceTimersByTime(1000);
    html = row('a', 'completed collapsed') + row('b', 'active', 'Turn the knob');
    vi.advanceTimersByTime(1001);
    expect(scrolls).toBe(1);
    // New Next text, then a new active row: both come into view
    html = row('a', 'completed collapsed') + row('b', 'active', 'Press the key');
    vi.advanceTimersByTime(1001);
    expect(scrolls).toBe(2);
    html = row('a', 'completed') + row('b', 'completed') + row('c', 'active', 'Press the key');
    vi.advanceTimersByTime(1001);
    expect(scrolls).toBe(3);
    cover.dispose();
  });

  it('brings a Next line that changed while its row was folded into view when the row is unfolded', () => {
    html = row('b', 'active', 'Turn the knob');
    const cover = new ClipboardCover();
    document.body.append(cover.element);
    vi.advanceTimersByTime(1);
    expect(scrolls).toBe(1);
    html = row('b', 'active collapsed', 'Turn the knob');
    vi.advanceTimersByTime(1001);
    html = row('b', 'active collapsed', 'Press the key');
    vi.advanceTimersByTime(1001);
    expect(scrolls).toBe(1);
    html = row('b', 'active', 'Press the key');
    vi.advanceTimersByTime(1001);
    expect(scrolls).toBe(2);
    cover.dispose();
  });
});
