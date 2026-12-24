import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Character, Emotion } from '@app/modal/character-enum';
import { renderCharacterPortrait } from '@app/modal/character-portrait';
import { installMarkupListeners, warnMissingPortrait } from '@app/utils/markup-listeners';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const fire = (el: Element, type: string) => el.dispatchEvent(new Event(type, { bubbles: type === 'click' }));

beforeAll(() => {
  installMarkupListeners();
  installMarkupListeners();
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('markup listeners', () => {
  it('swaps a portrait for its plate when the image fails, and back when a later one loads', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    document.body.innerHTML = renderCharacterPortrait(Character.CHARLIE_BROOKS, Emotion.HAPPY);
    const img = document.querySelector('img') as HTMLImageElement;
    const plate = img.nextElementSibling as HTMLElement;
    expect([img.hidden, plate.hidden]).toEqual([false, true]);
    fire(img, 'error');
    expect([img.hidden, plate.hidden]).toEqual([true, false]);
    fire(img, 'load');
    expect([img.hidden, plate.hidden]).toEqual([false, true]);
  });

  it('uses the placeholder of a card once', () => {
    document.body.innerHTML = '<img src="/a.png" data-fallback-src="/images/placeholder.png" />';
    const img = document.querySelector('img') as HTMLImageElement;
    fire(img, 'error');
    expect(img.getAttribute('src')).toBe('/images/placeholder.png');
    img.setAttribute('src', '/b.png');
    fire(img, 'error');
    expect(img.getAttribute('src')).toBe('/b.png');
  });

  it('folds and unfolds an objective once per click', () => {
    document.body.innerHTML = '<li><div class="objective-header"><strong>Step</strong></div></li>';
    fire(document.querySelector('strong') as Element, 'click');
    expect(document.querySelector('li')?.className).toBe('collapsed');
  });

  it('warns once per missing portrait', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    warnMissingPortrait('/a.png');
    warnMissingPortrait('/a.png');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('has no inline handler left in src', () => {
    const inline = /<[a-z][^<>\n]*\son[a-z]+=\\?["'$]/u;
    const found = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !/^(private|vendor)[\\/]/u.test(f))
      .filter((f) => inline.test(readFileSync(join('src', f), 'utf8').replace(/\$\{[^}]*\}/gu, '')));
    expect(found).toEqual([]);
  });
});
