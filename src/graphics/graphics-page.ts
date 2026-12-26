import { getAssetUrl } from '@app/utils/asset-url';
import type { Graphics } from './graphics-check';
import '@app/pages/mission-loading-screen.css';
import './graphics.css';

/** The campaigns whose stations are 3D places */
const CAMPAIGNS_3D: ReadonlySet<string> = new Set(['nats', 'nats-eu', 'ham-sdr', 'frontline']);

/** Campaign 6 has no other picture of its site, so its sandboxes need 3D too */
export const needs3d = (campaignId: string | undefined, isSandbox: boolean): boolean => campaignId === 'frontline' || (!isSandbox && CAMPAIGNS_3D.has(campaignId ?? ''));

const WORDS: Record<Exclude<Graphics, 'hardware'>, { title: string; missing: string }> = {
  none: {
    title: 'This browser cannot show 3D',
    missing:
      'The stations of this campaign are 3D places. They need WebGL 2, and this browser does not offer it: it is switched off, blocked, the browser is too old, or the graphics driver does not work.',
  },
  software: {
    title: '3D will be slow on this computer',
    missing:
      'The stations of this campaign are 3D places. This browser draws them with the processor, not with a graphics card. A room can take a minute to open, and the picture is rough.',
  },
};

export const WHAT_TO_TRY = [
  'Switch on hardware acceleration (also called graphics acceleration) in the browser settings, then restart the browser.',
  'Update the browser, or open the game in another one.',
  'Update the driver of the graphics card.',
  'Restart the computer.',
];

export const tryList = (): HTMLUListElement => {
  const list = document.createElement('ul');
  list.append(...WHAT_TO_TRY.map((text) => Object.assign(document.createElement('li'), { textContent: text })));

  return list;
};

export const button = (text: string, press: () => void): HTMLButtonElement => {
  const el = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
  el.addEventListener('click', press);

  return el;
};

/** Tab stays inside, Escape is the way out */
export function keepKeys(el: HTMLElement, leave: () => void): void {
  el.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') leave();
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const buttons = [...el.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus();
  });
}

export interface GraphicsPageOptions {
  graphics: Exclude<Graphics, 'hardware'>;
  imageUrl: string;
  onBack: () => void;
  onRetry: () => void;
  onContinue: () => void;
}

/** Shown in place of a mission that this browser cannot draw, or only slowly */
export class GraphicsPage {
  private readonly el_ = document.createElement('section');

  constructor({ graphics, imageUrl, onBack, onRetry, onContinue }: GraphicsPageOptions) {
    const { title, missing } = WORDS[graphics];
    this.el_.className = 'mission-loading-screen graphics-page';
    this.el_.setAttribute('role', 'dialog');
    this.el_.setAttribute('aria-modal', 'true');
    this.el_.setAttribute('aria-labelledby', 'graphics-page-title');
    this.el_.dataset.graphics = graphics;
    const image = Object.assign(document.createElement('img'), { src: getAssetUrl(`/assets/campaigns/${imageUrl}`), alt: '' });
    const content = document.createElement('div');
    content.className = 'mission-loading-content';
    const line = (tag: string, text: string): HTMLElement => Object.assign(document.createElement(tag), { textContent: text });
    const heading = line('h1', title);
    heading.id = 'graphics-page-title';
    const buttons = document.createElement('div');
    buttons.className = 'graphics-page-buttons';
    if (graphics === 'software') buttons.append(button('Continue anyway', onContinue));
    buttons.append(button('Check again', onRetry), button('Back to missions', onBack));
    content.append(
      line('span', 'SIGNAL RANGE / GRAPHICS CHECK'),
      heading,
      line('p', missing),
      line('h2', 'What to try'),
      tryList(),
      line('p', 'The mission has not started. Your saved progress is as you left it.'),
      buttons
    );
    this.el_.append(image, content);
    keepKeys(this.el_, onBack);
    document.body.append(this.el_);
    buttons.querySelector('button')?.focus({ preventScroll: true });
  }

  dispose(): void {
    this.el_.remove();
  }
}
