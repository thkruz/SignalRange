import { displayPreferences } from '../../src/game-menu/display-preferences';
import { endTour, startTour, TOUR_STEPS } from '../../src/onboarding/controls-tour';
import { firstRunAllowed, hasSeen, setSeen } from '../../src/onboarding/first-run';
import { SHORTCUTS } from '../../src/onboarding/shortcuts';
import { PAPER_KEYS } from '../../src/site3d/station/room-input';

describe('first run', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    endTour();
    document.body.innerHTML = '';
  });

  it('leaves a driven browser alone unless a cookie asks', () => {
    expect(firstRunAllowed('', false)).toBe(true);
    expect(firstRunAllowed('', true)).toBe(false);
    expect(firstRunAllowed('a=1; sr-first-run=on', true)).toBe(true);
    expect(firstRunAllowed('sr-first-run=off', false)).toBe(false);
  });

  it('remembers each part by itself', () => {
    setSeen('setup');
    expect(hasSeen('setup')).toBe(true);
    expect(hasSeen('tour')).toBe(false);
  });

  it('runs the tour only in a standing station room, and Skip ends it for good', () => {
    expect(startTour()).toBe(false);
    document.body.innerHTML = '<div class="station-room" data-seat="standing" tabindex="-1"></div>';
    expect(startTour()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(document.querySelector('.controls-tour h2')?.textContent).toBe(TOUR_STEPS[0].title);
    document.querySelector<HTMLButtonElement>('[data-tour="next"]')?.click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(document.querySelector('.controls-tour h2')?.textContent).toBe('Mission brief');
    document.querySelector<HTMLButtonElement>('[data-tour="skip"]')?.click();
    expect(document.querySelector('.controls-tour')).toBeNull();
    expect(hasSeen('tour')).toBe(true);
  });

  it('lists the keys of the papers', () => {
    const rooms = SHORTCUTS.find((g) => g.group === 'Station rooms')?.keys.map(([key]) => key);
    for (const key of Object.keys(PAPER_KEYS)) expect(rooms).toContain(key.toUpperCase());
  });

  it('switches the color-safe class without a reload, and keeps the choice', () => {
    displayPreferences.set({ colorVision: 'safe' });
    expect(document.documentElement.classList.contains('color-safe')).toBe(true);
    expect(JSON.parse(localStorage.getItem('__SR_DISPLAY__') ?? '{}').colorVision).toBe('safe');
    displayPreferences.set({ colorVision: 'standard' });
    expect(document.documentElement.classList.contains('color-safe')).toBe(false);
  });
});
