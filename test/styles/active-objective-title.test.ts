import { readFileSync } from 'node:fs';
import { transform } from 'lightningcss';

/** A style sheet as the page gets it, with nested rules written out for jsdom */
const none = (): [] => [];
const sheet = (file: string): string =>
  transform({
    filename: file,
    code: readFileSync(file),
    targets: { chrome: 100 << 16 },
    errorRecovery: true,
    visitor: { Rule: { keyframes: none, media: none, supports: none } },
  }).code.toString();

const luminance = (color: string): number => {
  const [r, g, b] = (color.match(/[\d.]+/gu) ?? []).map((v) => {
    const c = Number(v) / 255;

    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);

  return (hi + 0.05) / (lo + 0.05);
};

/** The title of the active objective inside `html`, with the page of `campaign` around it */
function title(campaign: string, html: (list: string) => string, hud = 'mc-minimal-hud'): { color: string; background: string } {
  const list = '<div class="objectives-checklist"><ul><li class="objective-item active"><div class="objective-header"><strong>Title</strong></div></li></ul></div>';
  document.head.innerHTML = ['src/objectives/objectives-manager.css', 'src/pages/mission-control/tabs/clipboard/clipboard-shell.css', 'src/ham/ui/panels/logbook.css']
    .map((f) => `<style>${sheet(f)}</style>`)
    .join('');
  document.documentElement.className = hud;
  document.body.className = `campaign-${campaign}`;
  document.body.innerHTML = html(list);
  const style = getComputedStyle(document.querySelector('strong') as HTMLElement);

  return { color: style.color, background: style.backgroundColor };
}
const box = (list: string): string => `<div id="draggable-html-box-checklist">${list}</div>`;
/** The dark window behind the list, and the paper of the logbook */
const WINDOW = 'rgb(11, 15, 20)';
const PAPER = 'rgb(241, 230, 201)';

describe('the title of the active objective', () => {
  afterEach(() => {
    document.head.innerHTML = document.body.innerHTML = document.body.className = document.documentElement.className = '';
  });

  it.each(['ham-sdr', 'frontline'])('can be read in the checklist window of %s', (campaign) => {
    expect(contrast(title(campaign, box).color, WINDOW)).toBeGreaterThan(4.5);
  });

  it('can be read on the notebook page', () => {
    const page = title('ham-sdr', (list) => `<div class="hl-front"><div class="cbk-checklist">${list}</div></div>`);
    expect(contrast(page.color, PAPER)).toBeGreaterThan(4.5);
  });

  it('keeps its dark color on the orange block of the full window', () => {
    expect(title('nats-eu', box, '').color).toBe('rgb(31, 31, 31)');
  });
});
