import { readFileSync } from 'node:fs';
import { transform } from 'lightningcss';

/**
 * The page tabs of the notebook. Every button fades its background color in 0.2 s, and a color gradient has none: a tab
 * that changes from a gradient to a color starts at transparent, so its dark words lie on the dark table. Each state
 * therefore names a color of its own.
 */
const FILE = 'src/presentation/minimal-hud/minimal-hud.css';
const css = transform({ filename: FILE, code: readFileSync(FILE), errorRecovery: true })
  .code.toString()
  // jsdom has no pointer: the hover rules go to a class
  .replaceAll(':hover', '.is-hovered');

const luminance = (color: string): number => {
  const [r, g, b] = (color.match(/[\d.]+/gu) ?? []).map((v) => {
    const c = Number(v) / 255;

    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Contrast of the words on the background color of a tab; 0 where the tab has no color of its own */
function contrast(pressed: boolean, hovered: boolean): number {
  document.head.innerHTML = `<style>${css}</style>`;
  document.body.innerHTML = `<div class="immersive-paper"><nav class="immersive-apps field-kit-sheets"><button aria-pressed="${pressed}" class="${hovered ? 'is-hovered' : ''}">Worksheets</button></nav></div>`;
  const style = getComputedStyle(document.querySelector('button') as HTMLElement);
  if (!/^rgb\(/u.test(style.backgroundColor)) return 0;
  const [hi, lo] = [luminance(style.color), luminance(style.backgroundColor)].sort((x, y) => y - x);

  return (hi + 0.05) / (lo + 0.05);
}

describe('the page tabs of the notebook', () => {
  afterEach(() => {
    document.head.innerHTML = document.body.innerHTML = '';
  });

  it.each([
    ['selected', true, false],
    ['selected, under the pointer', true, true],
    ['not selected', false, false],
    ['not selected, under the pointer', false, true],
  ])('can be read when %s', (_name, pressed, hovered) => {
    expect(contrast(pressed, hovered)).toBeGreaterThan(4.5);
  });
});
