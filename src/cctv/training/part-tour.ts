import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import type { PartView } from './part-views';
import './part-tour.css';

interface Spot {
  x: number;
  y: number;
}

interface PlacedLabel extends Spot {
  isLeft: boolean;
}

/** Pixels between a spot and its words, and from one line of words to the next */
const REACH = 38;
const ROW = 34;
const EDGE = 12;

/**
 * Puts words beside the spots they name. Spots left of the middle one get theirs on the left, unless the words would
 * run under the card or off the glass. Words that would cover each other move down. All in pixels.
 */
export function placeLabels(spots: readonly Spot[], widths: readonly number[], glass: { width: number; height: number }, card: { right: number; top: number }): PlacedLabel[] {
  const middle = spots.reduce((sum, { x }) => sum + x, 0) / Math.max(1, spots.length);
  const placed: PlacedLabel[] = spots.map(({ x, y }, i) => {
    const wall = y > card.top - ROW ? card.right : 0;
    const fitsLeft = x - REACH - widths[i] > wall + EDGE;
    const fitsRight = x + REACH + widths[i] < glass.width - EDGE;
    const isInWay = spots.some((other) => other.x > x && other.x < x + REACH + widths[i] && Math.abs(other.y - y) < ROW);
    const isLeft = fitsLeft && (x < middle - 1 || !fitsRight || isInWay);

    return { x: isLeft ? x - REACH - widths[i] : x + REACH, y: y - ROW / 2, isLeft };
  });
  const done: { x: number; y: number; width: number }[] = [];
  for (const i of [...placed.keys()].sort((a, b) => placed[a].y - placed[b].y)) {
    const label = placed[i];
    const width = widths[i];
    for (const other of done) {
      const isBeside = label.x > other.x + other.width + EDGE || other.x > label.x + width + EDGE;
      if (!isBeside && label.y < other.y + ROW) label.y = other.y + ROW;
    }
    done.push({ x: label.x, y: label.y, width });
    done.sort((a, b) => a.y - b.y);
  }

  return placed;
}

/** What is written over a close-up: the card with the explanation, the list of parts, and a name on every spot */
export class PartTour {
  readonly el: HTMLElement;
  private readonly card_: HTMLElement;
  private readonly list_: HTMLElement;
  private readonly lines_: SVGSVGElement;
  private readonly names_: HTMLElement;
  private readonly listButton_: HTMLButtonElement;
  private index_ = -1;

  constructor(
    private readonly views_: readonly PartView[],
    private readonly onChange_: (view: PartView) => void
  ) {
    this.el = document.createElement('section');
    this.el.setAttribute('aria-label', 'Close-ups of the parts');
    this.el.className = 'part-tour';
    this.el.hidden = true;
    this.el.innerHTML = html`
      <div class="part-veil"></div>
      <svg class="part-lines" aria-hidden="true"></svg>
      <div class="part-names" aria-hidden="true"></div>
      <div class="part-card">
        <div class="part-words" aria-live="polite">
          <h2 class="part-name"></h2>
          <p class="part-does"></p>
          <h3>What to check</h3>
          <p class="part-check"></p>
        </div>
        <ul class="part-list" hidden>
          ${this.views_.map(({ name }, i) => `<li><button type="button" data-part="${i}">${name}</button></li>`).join('')}
        </ul>
        <div class="part-steps">
          <button type="button" class="part-back" aria-label="Previous part" title="Previous part (left arrow)">◀</button>
          <button type="button" class="part-all" aria-expanded="false"></button>
          <button type="button" class="part-next" aria-label="Next part" title="Next part (right arrow)">▶</button>
        </div>
      </div>
    `;
    this.card_ = qs('.part-card', this.el);
    this.list_ = qs('.part-list', this.el);
    this.names_ = qs('.part-names', this.el);
    this.lines_ = qs<HTMLElement>('.part-lines', this.el) as unknown as SVGSVGElement;
    this.listButton_ = qs<HTMLButtonElement>('.part-all', this.el);
    qs('.part-back', this.el).addEventListener('click', () => this.step(-1));
    qs('.part-next', this.el).addEventListener('click', () => this.step(1));
    this.listButton_.addEventListener('click', () => this.showList_(this.listButton_.getAttribute('aria-expanded') !== 'true'));
    this.list_.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-part]');
      if (!button) return;
      this.show_(Number(button.dataset.part));
      this.listButton_.focus({ preventScroll: true });
    });
  }

  get view(): PartView | null {
    return this.el.hidden ? null : (this.views_[this.index_] ?? null);
  }

  /** Opens at a part, or where the last visit ended. False when this station has no such part. */
  open(id?: string): boolean {
    const index = id === undefined ? Math.max(0, this.index_) : this.views_.findIndex((view) => view.id === id);
    if (!this.views_[index]) return false;
    this.el.hidden = false;
    this.show_(index);

    return true;
  }

  close(): void {
    this.el.hidden = true;
  }

  step(by: 1 | -1): void {
    this.show_((this.index_ + by + this.views_.length) % this.views_.length);
  }

  /** Spots as shares of the picture, in the order of the view's labels */
  drawLabels(spots: readonly Spot[]): void {
    const glass = { width: this.el.clientWidth, height: this.el.clientHeight };
    const names = [...this.names_.children] as HTMLElement[];
    const at = spots.map(({ x, y }) => ({ x: x * glass.width, y: y * glass.height }));
    const card = { right: this.card_.offsetLeft + this.card_.offsetWidth, top: this.card_.offsetTop };
    const widths = names.map((name) => name.offsetWidth);
    const placed = placeLabels(at, widths, glass, card);
    for (const [i, { x, y, isLeft }] of placed.entries()) {
      names[i].style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      const [line, dot] = this.lines_.children[i].children;
      line.setAttribute('d', `M${at[i].x.toFixed(1)} ${at[i].y.toFixed(1)}L${(isLeft ? x + widths[i] : x).toFixed(1)} ${(y + ROW / 2 - 2).toFixed(1)}`);
      dot.setAttribute('cx', at[i].x.toFixed(1));
      dot.setAttribute('cy', at[i].y.toFixed(1));
    }
  }

  private show_(index: number): void {
    const view = this.views_[index];
    this.index_ = index;
    this.showList_(false);
    qs('.part-name', this.el).textContent = view.name;
    qs('.part-does', this.el).textContent = view.does;
    qs('.part-check', this.el).textContent = view.check;
    this.listButton_.textContent = `All parts  ${index + 1}/${this.views_.length}`;
    for (const button of this.list_.querySelectorAll<HTMLButtonElement>('[data-part]')) {
      if (Number(button.dataset.part) === index) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    this.names_.replaceChildren(
      ...view.labels.map(({ text }) => {
        const name = document.createElement('span');
        name.textContent = text;

        return name;
      })
    );
    this.lines_.innerHTML = view.labels.map(() => '<g><path /><circle r="4.5" /></g>').join('');
    // A cut, not a flight: the way from one part to the next would lead through the dish
    const veil = qs('.part-veil', this.el);
    veil.replaceWith(veil.cloneNode());
    this.onChange_(view);
  }

  private showList_(isShown: boolean): void {
    this.list_.hidden = !isShown;
    qs('.part-words', this.el).hidden = isShown;
    this.listButton_.setAttribute('aria-expanded', String(isShown));
    if (isShown) this.list_.querySelector<HTMLButtonElement>('[aria-current]')?.focus();
  }
}
