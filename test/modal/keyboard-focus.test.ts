import { readFileSync } from 'node:fs';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { Character } from '@app/modal/character-enum';
import { DialogManager } from '@app/modal/dialog-manager';
import { DraggableHtmlBox } from '@app/modal/draggable-html-box';
import { ModalManager } from '@app/modal/modal-manager';
import { QuizModal } from '@app/modal/quiz-modal';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('draggabilly', () => ({
  default: class {
    on(): void {}
  },
}));
vi.mock('@app/sound/sound-manager', () => ({
  default: { getInstance: () => ({ play: vi.fn(), playCustom: vi.fn(), stopCustom: vi.fn(), isCustomAudioPlaying: () => false }) },
}));

const DOCS = 'https://docs.signalrange.space';
const byId = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

/** The key goes where the focus is; the browser would move on if nobody took it */
const press = (key: string, init: KeyboardEventInit = {}): boolean =>
  !(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'checkVisibility', {
    configurable: true,
    value(this: HTMLElement) {
      for (let el: HTMLElement | null = this; el; el = el.parentElement) if (el.style.display === 'none') return false;
      return this.isConnected;
    },
  });
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="root"></div><div id="app-shell-page"><button id="behind">Behind</button><button data-item="brief" id="brief">Mission brief</button></div>';
});

afterEach(() => {
  DialogManager.getInstance().clearQueue();
  DialogManager.getInstance().hide();
  vi.runOnlyPendingTimers();
  QuizModal.destroy();
  ModalManager.getInstance().hide();
  EventBus.destroy();
  document.body.innerHTML = '';
  Reflect.deleteProperty(HTMLElement.prototype, 'checkVisibility');
  vi.useRealTimers();
});

describe('a conversation', () => {
  const say = (text = 'Hello'): void => DialogManager.getInstance().show(text, Character.CHARLIE_BROOKS, '/a.mp3');
  const next = (): void => {
    vi.advanceTimersByTime(DialogManager.REVEAL_DELAY_MS);
    press('Enter');
    vi.advanceTimersByTime(300);
  };

  it('keeps Tab, in both directions', () => {
    byId('behind').focus();
    say();
    const overlay = document.querySelector('.dialog-overlay');
    expect(document.activeElement).toBe(overlay);
    expect(press('Tab')).toBe(true);
    expect(press('Tab', { shiftKey: true })).toBe(true);
    expect(document.activeElement).toBe(overlay);
  });

  it('takes Tab back when a click behind it has the focus', () => {
    say();
    byId('behind').focus();
    expect(press('Tab')).toBe(true);
    expect(document.activeElement?.className).toContain('dialog-overlay');
  });

  it('leaves Tab to a native window over it', () => {
    say();
    document.body.insertAdjacentHTML('beforeend', '<dialog open><button id="resume"></button></dialog>');
    byId('resume').focus();
    expect(press('Tab')).toBe(false);
  });

  it('lets Tab go when it has closed', () => {
    byId('behind').focus();
    say();
    next();
    expect(press('Tab')).toBe(false);
  });

  it('gives the focus back after its last line', () => {
    byId('behind').focus();
    say('one');
    say('two');
    next();
    expect(document.activeElement).toBe(document.body);
    vi.advanceTimersByTime(50);
    next();
    expect(document.activeElement).toBe(byId('behind'));
  });

  it('goes on to the waiting question, else to the brief, when the control before is gone', () => {
    byId('behind').focus();
    say();
    byId('behind').remove();
    next();
    expect(document.activeElement).toBe(byId('brief'));

    say();
    byId('brief').style.display = 'none';
    document.body.insertAdjacentHTML('beforeend', '<div class="pending-quiz-indicator show"><button id="open"></button></div>');
    next();
    expect(document.activeElement).toBe(byId('open'));
  });

  it('does not press the control with the Enter that is still held', () => {
    byId('behind').focus();
    say();
    next();
    expect(press('Enter', { repeat: true })).toBe(true);
    expect(press('Enter', { repeat: true })).toBe(true);
    document.activeElement?.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    expect(press('Enter')).toBe(false);
  });
});

describe('an answered question', () => {
  it('keeps Tab until Continue', () => {
    QuizModal.getInstance();
    EventBus.getInstance().emit(Events.QUIZ_SHOW, { objectiveId: 'o', conditionIndex: 0, question: 'Q?', options: ['yes', 'no'], correctIndex: 0, pointPenalty: 5 } as never);
    byId('behind').focus();
    expect(press('Tab')).toBe(false);
    document.querySelector<HTMLElement>('.quiz-option-btn[data-index="0"]')?.click();
    const proceed = byId('quiz-continue-btn');
    expect(document.activeElement).toBe(proceed);
    expect(press('Tab')).toBe(true);
    expect(document.activeElement).toBe(proceed);
    proceed.click();
    expect(document.activeElement).toBe(byId('brief'));
    byId('behind').focus();
    expect(press('Tab')).toBe(false);
  });
});

describe('a help window', () => {
  it('keeps Tab', () => {
    ModalManager.getInstance().show('Help', '<p>Text</p>');
    press('Tab');
    expect(document.activeElement?.className).toBe('hm-modal-close');
    expect(press('Tab')).toBe(true);
  });
});

describe('the brief', () => {
  const open = (): { box: DraggableHtmlBox; frame: HTMLIFrameElement } => {
    byId('brief').focus();
    const box = new DraggableHtmlBox('Mission Brief', 'mission-brief', `${DOCS}/campaign-1/scenario-1`, 'app-shell-page');
    box.open();
    return { box, frame: document.querySelector('iframe') as HTMLIFrameElement };
  };
  const tell = (origin: string, source: Window | null, data: unknown = { type: 'signalrange:escape' }): void => {
    window.dispatchEvent(new MessageEvent('message', { origin, source, data }));
  };

  it('has a Close button after its page', () => {
    const { box, frame } = open();
    const close = document.querySelector<HTMLButtonElement>('.draggable-html-box__foot-close');
    expect(close && frame.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    close?.focus();
    close?.click();
    expect(box.isOpen).toBe(false);
    expect(document.activeElement).toBe(byId('brief'));
  });

  it('closes on Escape from its page, and on nothing else', () => {
    const { box, frame } = open();
    tell('https://example.com', frame.contentWindow);
    tell(DOCS, window);
    tell(DOCS, null);
    tell(DOCS, frame.contentWindow, { type: 'other' });
    tell(DOCS, frame.contentWindow, null);
    expect(box.isOpen).toBe(true);
    tell(DOCS, frame.contentWindow);
    expect(box.isOpen).toBe(false);
  });
});

describe('colors and focus marks of the first mission', () => {
  const rule = (file: string, selector: string): string => {
    const css = readFileSync(`src/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
    const at = css.indexOf(`${selector} {`);
    expect(at, selector).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  };
  const light = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string): number => {
    const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const color = (css: string): string => /[\s;]color: (#[\da-f]{6})/u.exec(css)?.[1] ?? '#ffffff';

  it('the title of the current objective can be read on its orange', () => {
    const css = rule('objectives/objectives-manager.css', '&.active');
    expect(css).toContain('background: orange');
    expect(contrast(color(css), '#ffa500')).toBeGreaterThanOrEqual(4.5);
  });

  it('"Correct!" can be read on the gray of the question', () => {
    // Measured in the walk: #137928 has 2.59 on it
    expect(contrast(color(rule('modal/quiz-modal.css', '\n.feedback-correct')), '#373737')).toBeGreaterThanOrEqual(4.5);
  });

  it('Open Quiz and the rows of the lists have a white line', () => {
    expect(rule('modal/pending-quiz-indicator.css', '.pending-quiz-indicator__open-btn:focus-visible')).toContain('outline: 3px solid #fff');
    expect(rule('pages/selection-browser.css', '.selection-item:focus-visible, .selection-page button:focus-visible, .selection-page a:focus-visible')).toContain(
      'outline: 2px solid #fff'
    );
  });

  it('the time penalty message is no Tab stop while it is away', () => {
    expect(rule('modal/time-penalty-toast.css', '.time-penalty-toast')).toContain('visibility: hidden');
    expect(rule('modal/time-penalty-toast.css', '.time-penalty-toast.show')).toContain('visibility: visible');
  });
});
