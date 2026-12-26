import { vi } from 'vitest';
import { EventBus } from '../../src/events/event-bus';
import { Events } from '../../src/events/events';
import { Character, Emotion } from '../../src/modal/character-enum';
import { DialogManager } from '../../src/modal/dialog-manager';

// Create mock functions outside of vi.mock factory
const mockPlayCustom = vi.fn();
const mockStopCustom = vi.fn();
const mockIsCustomAudioPlaying = vi.fn(() => false);

// Mock SoundManager
vi.mock('../../src/sound/sound-manager', () => ({
  __esModule: true,
  default: {
    getInstance: () => ({
      playCustom: mockPlayCustom,
      stopCustom: mockStopCustom,
      isCustomAudioPlaying: mockIsCustomAudioPlaying,
    }),
  },
}));

// Mock DialogHistoryManager
vi.mock('../../src/modal/dialog-history-manager', () => ({
  DialogHistoryManager: {
    getInstance: vi.fn(() => ({
      addEntry: vi.fn(),
    })),
  },
}));

// Mock character utilities
vi.mock('../../src/modal/character-enum', () => ({
  Character: {
    CHARLIE_BROOKS: 'charlie_brooks',
    CATHERINE_VEGA: 'catherine_vega',
  },
  Emotion: {
    NEUTRAL: 'neutral',
    HAPPY: 'happy',
    ANGRY: 'angry',
  },
  UNCAST_CHARACTER_AVATAR: '/images/placeholder-avatar.png',
  CharacterAvatars: {
    charlie_brooks: '/assets/characters/charlie-brooks.png',
    catherine_vega: '/assets/characters/catherine-vega.png',
  },
  CharacterNames: {
    charlie_brooks: 'Charlie Brooks',
    catherine_vega: 'Catherine Vega',
  },
  CharacterTitles: {
    charlie_brooks: 'Senior Ground Station Operator',
    catherine_vega: 'Ground Station Operator',
  },
  CharacterCompany: {
    charlie_brooks: 'SeaLink Satellite',
    catherine_vega: 'SeaLink Satellite',
  },
  getCharacterAvatarUrl: vi.fn(() => '/test-avatar.png'),
}));

// Mock html utility
vi.mock('../../src/engine/utils/development/formatter', () => ({
  html: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((result, str, i) => result + str + (values[i] ?? ''), ''),
}));

// Mock qs utility - note: can't use document directly in mock factory
vi.mock('../../src/engine/utils/query-selector', () => ({
  qs: vi.fn((selector: string, parent?: HTMLElement) => {
    const context = parent ?? global.document;
    return context?.querySelector(selector);
  }),
}));

describe('DialogManager', () => {
  let dialogManager: DialogManager;
  let eventBus: EventBus;

  beforeEach(() => {
    // Reset singleton
    (DialogManager as any).instance = null;
    EventBus.destroy();

    // Clear DOM
    document.body.innerHTML = '';

    eventBus = EventBus.getInstance();
    dialogManager = DialogManager.getInstance();

    // Disable auto-close for testing
    window.AUTO_CLOSE_DIALOGS = false;

    vi.useFakeTimers();
  });

  afterEach(() => {
    // Clean up any dialogs
    document.body.innerHTML = '';
    (DialogManager as any).instance = null;
    EventBus.destroy();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  describe('Singleton Pattern', () => {
    it('should return singleton instance', () => {
      const instance1 = DialogManager.getInstance();
      const instance2 = DialogManager.getInstance();

      expect(instance1).toBe(instance2);
    });
  });

  describe('Show Dialog', () => {
    it('should create dialog element when showing', () => {
      expect(dialogManager.isShowing()).toBe(false);

      dialogManager.show('Test message', Character.CHARLIE_BROOKS, '/audio/test.mp3', 'Test Dialog');

      expect(dialogManager.isShowing()).toBe(true);
      expect(document.querySelector('.dialog-overlay')).toBeTruthy();
    });

    it('should include dialog content elements', () => {
      dialogManager.show('Hello world', Character.CHARLIE_BROOKS, '/audio/test.mp3', 'Test');

      expect(document.querySelector('.dialog-box')).toBeTruthy();
      expect(document.querySelector('.dialog-content')).toBeTruthy();
      expect(document.querySelector('.dialog-avatar')).toBeTruthy();
      expect(document.querySelector('.dialog-text')).toBeTruthy();
    });

    it('should display the dialog text', () => {
      dialogManager.show('This is a test message', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      const textElement = document.querySelector('.dialog-text');
      expect(textElement?.textContent).toContain('This is a test message');
    });

    it('stamps {{stationTime}} with the clock at the moment the dialog opens (nats-r4-s21-F1)', () => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 1, 14, 10, 35, 50));
      dialogManager.show('<em>[Regulator coordination desk - SYSTEM notification, {{stationTime}}]</em>', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      expect(document.querySelector('.dialog-text')?.textContent).toContain('SYSTEM notification, 10:35]');
      vi.mocked(Date.now).mockRestore();
    });

    it('should add visible class after animation frame', () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      // Run animation frame
      vi.runAllTimers();

      const overlay = document.querySelector('.dialog-overlay');
      expect(overlay?.classList.contains('dialog-visible')).toBe(true);
    });

    it('should set current audio URL', () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/custom.mp3');

      expect(dialogManager.currentAudioUrl).toBe('/audio/custom.mp3');
    });
  });

  describe('Dialog Queue', () => {
    it('should queue dialogs when one is already showing', () => {
      // Show first dialog
      dialogManager.show('First message', Character.CHARLIE_BROOKS, '/audio/first.mp3');

      // Queue second dialog
      dialogManager.show('Second message', Character.CATHERINE_VEGA, '/audio/second.mp3');

      // Only first dialog should be visible
      const textElement = document.querySelector('.dialog-text');
      expect(textElement?.textContent).toContain('First message');
    });

    it('should show next dialog when current is hidden', () => {
      // Show first dialog
      dialogManager.show('First message', Character.CHARLIE_BROOKS, '/audio/first.mp3');

      // Queue second dialog
      dialogManager.show('Second message', Character.CATHERINE_VEGA, '/audio/second.mp3');

      // Hide first dialog
      dialogManager.hide();

      // Wait for fade-out transition (300ms) and queue processing (50ms)
      vi.advanceTimersByTime(400);

      // Second dialog should now be visible
      expect(dialogManager.isShowing()).toBe(true);
    });

    it('stays busy through the gap between two queued dialogs (nats-r3-s03-F3)', () => {
      expect(dialogManager.isBusy()).toBe(false);
      dialogManager.show('First message', Character.CHARLIE_BROOKS, '/audio/first.mp3');
      dialogManager.show('Second message', Character.CATHERINE_VEGA, '/audio/second.mp3');
      dialogManager.hide();
      // After the fade-out the second line has left the queue but is not on screen yet
      vi.advanceTimersByTime(320);
      expect(dialogManager.isShowing()).toBe(false);
      expect(dialogManager.isBusy()).toBe(true);
      vi.advanceTimersByTime(100);
      expect(dialogManager.isShowing()).toBe(true);
      dialogManager.hide();
      vi.advanceTimersByTime(400);
      expect(dialogManager.isBusy()).toBe(false);
    });

    it('should clear dialog queue', () => {
      // Show first dialog
      dialogManager.show('First message', Character.CHARLIE_BROOKS, '/audio/first.mp3');

      // Queue additional dialogs
      dialogManager.show('Second message', Character.CATHERINE_VEGA, '/audio/second.mp3');
      dialogManager.show('Third message', Character.CHARLIE_BROOKS, '/audio/third.mp3');

      // Clear the queue
      dialogManager.clearQueue();

      // Hide current dialog
      dialogManager.hide();
      vi.advanceTimersByTime(400);

      // No more dialogs should appear
      expect(dialogManager.isShowing()).toBe(false);
    });
  });

  describe('Hide Dialog', () => {
    it('should remove dialog element when hiding', () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      expect(dialogManager.isShowing()).toBe(true);

      dialogManager.hide();

      // Wait for fade-out transition
      vi.advanceTimersByTime(350);

      expect(dialogManager.isShowing()).toBe(false);
      expect(document.querySelector('.dialog-overlay')).toBeFalsy();
    });

    it('should clear current audio URL when hiding', () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      expect(dialogManager.currentAudioUrl).toBe('/audio/test.mp3');

      dialogManager.hide();

      expect(dialogManager.currentAudioUrl).toBeNull();
    });

    it('should emit DIALOG_DISMISSED event when hiding', () => {
      const callback = vi.fn();
      eventBus.on(Events.DIALOG_DISMISSED, callback);

      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      dialogManager.hide();
      vi.advanceTimersByTime(350);

      expect(callback).toHaveBeenCalled();
    });

    it('should do nothing if no dialog is showing', () => {
      expect(() => dialogManager.hide()).not.toThrow();
      expect(dialogManager.isShowing()).toBe(false);
    });
  });

  describe('Hold to Skip', () => {
    it('should attach mouse event listeners', () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      const overlay = document.querySelector('.dialog-overlay');
      expect(overlay).toBeTruthy();

      // Verify listeners are stored
      expect((overlay as any)._holdListeners).toBeDefined();
      expect((overlay as any)._holdListeners.mousedown).toBeDefined();
      expect((overlay as any)._holdListeners.mouseup).toBeDefined();
      expect((overlay as any)._holdListeners.mouseleave).toBeDefined();
    });

    it('should show skip indicator on mousedown', () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      const overlay = document.querySelector('.dialog-overlay') as HTMLElement;
      const skipIndicator = document.querySelector('.dialog-skip-indicator') as HTMLElement;

      // Simulate mousedown
      const mousedownEvent = new MouseEvent('mousedown', { bubbles: true });
      overlay.dispatchEvent(mousedownEvent);

      expect(skipIndicator?.classList.contains('dialog-skip-visible')).toBe(true);
    });

    it('should hide skip indicator on mouseup', () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      const overlay = document.querySelector('.dialog-overlay') as HTMLElement;
      const skipIndicator = document.querySelector('.dialog-skip-indicator') as HTMLElement;

      // Simulate mousedown then mouseup
      overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      overlay.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

      expect(skipIndicator?.classList.contains('dialog-skip-visible')).toBe(false);
    });

    it('should hide skip indicator on mouseleave', () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      const overlay = document.querySelector('.dialog-overlay') as HTMLElement;
      const skipIndicator = document.querySelector('.dialog-skip-indicator') as HTMLElement;

      // Simulate mousedown then mouseleave
      overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      overlay.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));

      expect(skipIndicator?.classList.contains('dialog-skip-visible')).toBe(false);
    });
  });

  describe('Click to Continue', () => {
    const show = () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');
      return document.querySelector('.dialog-overlay') as HTMLElement;
    };
    const click = (overlay: HTMLElement) => {
      overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      overlay.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    };

    it('ignores a click before the reveal delay so an in-flight click cannot dismiss it unread', () => {
      const overlay = show();
      click(overlay);
      expect(dialogManager.currentAudioUrl).toBe('/audio/test.mp3');
      expect(overlay.classList.contains('dialog-revealed')).toBe(false);
    });

    it('lets scripted players dismiss a revealed briefing without waiting for the voice or CSS animations', () => {
      vi.stubEnv('NODE_ENV', 'development');
      window.__SR_MANUAL_CLOCK__ = true;
      try {
        const overlay = show();
        vi.advanceTimersByTime(0);
        expect(overlay.classList.contains('dialog-revealed')).toBe(true);
        expect(dialogManager.currentAudioUrl).toBe('/audio/test.mp3');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        vi.advanceTimersByTime(0);
        expect(dialogManager.currentAudioUrl).toBeNull();
        expect(overlay.isConnected).toBe(false);
      } finally {
        delete window.__SR_MANUAL_CLOCK__;
        vi.unstubAllEnvs();
      }
    });

    it('closes on a click after the reveal delay and shows the hint first', () => {
      const overlay = show();
      vi.advanceTimersByTime(DialogManager.REVEAL_DELAY_MS);
      expect(overlay.classList.contains('dialog-revealed')).toBe(true);
      click(overlay);
      expect(dialogManager.currentAudioUrl).toBeNull();
    });

    it('closes on Space and Enter after the reveal delay, and ignores other keys', () => {
      show();
      vi.advanceTimersByTime(DialogManager.REVEAL_DELAY_MS);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      expect(dialogManager.currentAudioUrl).toBe('/audio/test.mp3');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      expect(dialogManager.currentAudioUrl).toBeNull();

      vi.advanceTimersByTime(400);
      show();
      vi.advanceTimersByTime(DialogManager.REVEAL_DELAY_MS);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(dialogManager.currentAudioUrl).toBeNull();
    });

    it('does not close on a release whose press began outside the dialog', () => {
      const overlay = show();
      vi.advanceTimersByTime(DialogManager.REVEAL_DELAY_MS);
      overlay.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      expect(dialogManager.currentAudioUrl).toBe('/audio/test.mp3');
    });

    it('stops listening for keys once hidden', () => {
      show();
      vi.advanceTimersByTime(DialogManager.REVEAL_DELAY_MS);
      dialogManager.hide();
      vi.advanceTimersByTime(400);
      const spy = vi.fn();
      eventBus.on(Events.DIALOG_DISMISSED, spy);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('Dismissal input does not reach the page (Phase 30 D6)', () => {
    const show = () => {
      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');
      vi.advanceTimersByTime(DialogManager.REVEAL_DELAY_MS);
      return document.querySelector('.dialog-overlay') as HTMLElement;
    };
    const toggleUnderneath = () => {
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.id = 'buc-mute';
      document.body.appendChild(toggle);
      return toggle;
    };

    it('swallows the keyup of the Space that closed it and leaves focus on the body', () => {
      const toggle = toggleUnderneath();
      const keyupSpy = vi.fn();
      toggle.addEventListener('keyup', keyupSpy);
      const overlay = show();
      expect(document.activeElement).toBe(overlay);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      expect(document.activeElement).toBe(document.body);
      const keyup = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
      toggle.dispatchEvent(keyup);
      expect(keyupSpy).not.toHaveBeenCalled();
      expect(keyup.defaultPrevented).toBe(true);
      // Only that one keyup: the next one goes through
      toggle.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      expect(keyupSpy).toHaveBeenCalledTimes(1);
    });

    it('swallows the click that follows a click-to-continue, then lets clicks through', () => {
      const toggle = toggleUnderneath();
      const overlay = show();
      overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      overlay.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      expect(dialogManager.currentAudioUrl).toBeNull();
      toggle.click();
      expect(toggle.checked).toBe(false);
      toggle.click();
      expect(toggle.checked).toBe(true);
    });

    it('a hold-to-skip press released after the dialog is gone does not operate the control under it', () => {
      const toggle = toggleUnderneath();
      const overlay = show();
      overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      // The hold completes (250 ms with no audio) and the overlay is removed
      vi.advanceTimersByTime(1000);
      expect(dialogManager.currentAudioUrl).toBeNull();
      expect(document.querySelector('.dialog-overlay')).toBeNull();
      // The operator lets go over the BUC mute toggle
      const mouseupSpy = vi.fn();
      toggle.addEventListener('mouseup', mouseupSpy);
      toggle.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      toggle.click();
      expect(mouseupSpy).not.toHaveBeenCalled();
      expect(toggle.checked).toBe(false);
      // The next deliberate click works
      toggle.click();
      expect(toggle.checked).toBe(true);
    });

    it('a keyboard dismissal never blocks a click, and the click guard expires after its window', () => {
      const toggle = toggleUnderneath();
      show();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      toggle.click();
      expect(toggle.checked).toBe(true);

      vi.advanceTimersByTime(400);
      const overlay = show();
      overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      overlay.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      vi.advanceTimersByTime(DialogManager.DISMISS_GUARD_MS + 1);
      toggle.click();
      expect(toggle.checked).toBe(false);
    });

    it('a programmatic hide swallows nothing', () => {
      const toggle = toggleUnderneath();
      show();
      dialogManager.hide();
      toggle.click();
      expect(toggle.checked).toBe(true);
    });
  });

  describe('Auto Close Dialogs Mode', () => {
    it('should immediately hide dialog when AUTO_CLOSE_DIALOGS is true', () => {
      window.AUTO_CLOSE_DIALOGS = true;

      dialogManager.show('Test', Character.CHARLIE_BROOKS, '/audio/test.mp3');

      // The hide() would have been called synchronously
      // But since we're in a test, we verify current audio URL is cleared
      expect(dialogManager.currentAudioUrl).toBeNull();
    });
  });

  describe('Emotion Support', () => {
    it('should accept optional emotion parameter', () => {
      expect(() => {
        dialogManager.show('Test message with emotion', Character.CHARLIE_BROOKS, '/audio/test.mp3', 'Test Dialog', Emotion.HAPPY);
      }).not.toThrow();

      expect(dialogManager.isShowing()).toBe(true);
    });

    it('should queue dialog with emotion', () => {
      dialogManager.show('First', Character.CHARLIE_BROOKS, '/audio/first.mp3');

      dialogManager.show('Second with emotion', Character.CATHERINE_VEGA, '/audio/second.mp3', 'Second Dialog', Emotion.ANGRY);

      // Verify dialog was queued (queue is private, so we test behavior)
      dialogManager.hide();
      vi.advanceTimersByTime(400);

      expect(dialogManager.isShowing()).toBe(true);
    });
  });
});
