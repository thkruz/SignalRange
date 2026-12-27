import { DisplayPreferences, displayPreferences } from '@app/game-menu/display-preferences';
import { bindGraphics, describeGraphics, graphicsHtml } from '@app/game-menu/graphics-section';
import { PRESETS, SETTING_ROWS, tellGraphics } from '@app/graphics/graphics-settings';
import { beforeEach, describe, expect, it } from 'vitest';

let root: HTMLElement;
const list = (id: string): HTMLSelectElement => root.querySelector<HTMLSelectElement>(`#setting-${id}`)!;
const chosen = (id: string): string => list(id).selectedOptions[0]?.textContent ?? '';
const choose = (id: string, label: string): void => {
  list(id).value = Array.from(list(id).options).find(({ textContent }) => textContent === label)!.value;
  list(id).dispatchEvent(new Event('change'));
};
const open = (): void => {
  root = document.createElement('div');
  root.innerHTML = graphicsHtml();
  bindGraphics(root);
};

beforeEach(() => {
  localStorage.clear();
  displayPreferences.set({ graphics: 'auto', customGraphics: PRESETS.medium, frameLimit: 'screen' });
  open();
});

describe('Graphics settings', () => {
  it('begins with Automatic, and offers the five presets and each setting alone', () => {
    expect(chosen('graphics')).toBe('Automatic');
    expect(Array.from(list('graphics').options, ({ textContent }) => textContent)).toEqual(['Automatic', 'Potato', 'Low', 'Medium', 'High', 'Ultra', 'Custom']);
    expect(root.querySelectorAll('details select')).toHaveLength(SETTING_ROWS.length);
  });

  it('shows the values of the preset, and turns into Custom with one changed', () => {
    choose('graphics', 'Ultra');
    expect(chosen('graphics-edges')).toBe('8x');
    choose('graphics-shadows', 'Coarse');
    expect(chosen('graphics')).toBe('Custom');
    expect(displayPreferences.prefs.customGraphics).toEqual({ ...PRESETS.ultra, shadows: 0.5 });
    expect(new DisplayPreferences().prefs).toMatchObject({ graphics: 'custom', customGraphics: { ...PRESETS.ultra, shadows: 0.5 } });
    choose('graphics-glow', 'Off');
    expect(displayPreferences.prefs.customGraphics).toEqual({ ...PRESETS.ultra, shadows: 0.5, glow: false });
  });

  it('says what Automatic uses now, and begins a change from there', () => {
    tellGraphics({ preset: 'low', settings: { ...PRESETS.low, density: 2 } });
    open();
    expect(root.querySelector('#setting-graphics-now')!.textContent).toBe('Now using: Low');
    expect(chosen('graphics-fullLight')).toBe('Simple');
    choose('graphics-contactShading', 'On');
    expect(displayPreferences.prefs.customGraphics).toEqual({ ...PRESETS.low, density: 2, contactShading: true });
    expect(root.querySelector('#setting-graphics-now')!.textContent).toBe('');
  });

  it('keeps the preset when the frame limit changes', () => {
    choose('graphics', 'High');
    choose('frame-limit', '30');
    expect(new DisplayPreferences().prefs).toMatchObject({ graphics: 'high', frameLimit: 30 });
    expect(describeGraphics()).toMatch(/^High; .*limit 30$/u);
  });

  it.each([
    ['auto', 'auto'],
    ['high', 'high'],
    ['low', 'potato'],
    ['toString', 'auto'],
  ])('takes over the old 3D quality "%s"', (quality3d, graphics) => {
    localStorage.setItem('__SR_DISPLAY__', JSON.stringify({ quality3d }));
    expect(new DisplayPreferences().prefs.graphics).toBe(graphics);
  });
});
