/**
 * @file place-view - A place in 3D that the player can walk through and work in
 * @description Lays the clickable parts of a place over the shared picture: name tag, highlight, click, menu, walking to a
 * spot and back, and the panel of a close look.
 */

import './place.css';
import { bindParts } from './bind';
import { lookPose, type Pose, standPose } from './camera';
import { dragToLook } from './drag';
import { hideHint, type MenuRequest, PartMenu } from './menu';
import { escapeHtml, morphInto, shapeSvg, svgOpen } from './overlay-svg';
import { actionItem, type ClickPoint, type Command, clickOn, type Here, inReach, menuOf, type PartAction, type PickablePart, type Place } from './place';
import { middle, type OutlinePoints, type Placed, placeParts } from './placement';
import type { StageClient } from './stage';

/** What the view needs of a stage (`SceneStage`) */
export interface PlaceStage {
  readonly parts: OutlinePoints;
  attach(client: StageClient): void;
  detach(client: StageClient): void;
  goTo(pose: Pose, instant?: boolean): void;
  pose(): Pose | null;
  isWalking(): boolean;
  drag(dx: number, dy: number): void;
  settle(): void;
  highlight(keys: readonly string[]): void;
}

export interface PlaceViewOptions {
  /** Where the player starts; the first spot when left out */
  spot?: string;
  /** The player went to another spot, or looks closely at something else */
  onMove?: (here: Here) => void;
}

const FOV = 60;

export class PlaceView {
  private here_: Here;
  private parts_: ReadonlyMap<string, PickablePart> = new Map();
  private placed_: ReadonlyMap<string, Placed> = new Map();
  private pointed_: string | null = null;
  /** Gets the keyboard back once the camera is still */
  private focusNext_: string | null = null;
  private aspect_ = 0;
  /** The close look the camera went to last */
  private stoodFor_ = '';
  private readonly svg_: SVGSVGElement;
  private readonly tag_ = document.createElement('div');
  private readonly panel_ = document.createElement('div');
  private readonly client_: StageClient;
  private readonly pointAgain_: () => void;

  constructor(
    private readonly host_: HTMLElement,
    private readonly stage_: PlaceStage,
    private readonly place_: Place,
    private readonly options_: PlaceViewOptions = {}
  ) {
    this.here_ = { spot: options_.spot ?? place_.spots[0].id, look: null };
    host_.classList.add('pv-host');
    host_.insertAdjacentHTML('beforeend', `${svgOpen(1, 'pv-overlay')}</svg>`);
    this.svg_ = host_.lastElementChild as SVGSVGElement;
    this.tag_.className = 'pv-tag';
    this.tag_.hidden = true;
    this.panel_.className = 'pv-panel';
    this.panel_.hidden = true;
    host_.append(this.tag_, this.panel_);
    this.client_ = { host: host_, moved: () => this.moved_(), returned: () => this.stand_(false) };
    dragToLook(host_, stage_, () => !stage_.isWalking());
    this.pointAgain_ = bindParts<Command>(this.svg_ as unknown as HTMLElement, {
      selector: '.pv-part',
      point: (el, by) => this.point_(by === 'pointer' || el?.matches(':focus-visible') ? el : null),
      choose: (el) => this.choose_(el),
      menu: (el) => this.menu_(el),
    });
    this.panel_.addEventListener('click', (ev) => this.press_(ev));
    this.panel_.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    host_.addEventListener('keydown', this.onKey_);
    this.read_();
    stage_.attach(this.client_);
    this.stand_(true);
  }

  here(): Here {
    return { ...this.here_ };
  }

  goTo(spot: string): void {
    this.move_({ spot, look: null });
  }

  lookAt(part: string): void {
    this.move_({ spot: this.here_.spot, look: part });
  }

  /** From a close look back to the spot */
  back(): void {
    if (this.here_.look !== null) {
      this.focusNext_ = this.here_.look;
      this.move_({ spot: this.here_.spot, look: null });
    }
  }

  /** Give a part the keyboard as soon as it is in the picture */
  focusOn(part: string): void {
    this.focusNext_ = part;
    this.moved_();
  }

  /** Something changed in the simulation: read the parts again. Actions do this by themselves. */
  refresh(): void {
    const looked = this.here_.look;
    const wasThere = looked !== null && this.parts_.has(looked);
    this.read_();
    // What was looked at is gone (unplugged, put away): no close look is left to step back from
    if (wasThere && !this.parts_.has(looked)) {
      this.here_ = { spot: this.here_.spot, look: null };
      this.stand_(false);
      this.options_.onMove?.(this.here());
    }
    // What is looked at has another size or place now
    if (this.here_.look !== null && this.closeupKey_() !== this.stoodFor_) this.stand_(false);
    this.placeOverlay_();
    this.fillPanel_();
    this.pointAgain_();
  }

  dispose(): void {
    PartMenu.close(false);
    this.stage_.detach(this.client_);
    this.host_.removeEventListener('keydown', this.onKey_);
    for (const el of [this.svg_, this.tag_, this.panel_]) el.remove();
    this.host_.classList.remove('pv-host');
  }

  private readonly onKey_ = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && this.here_.look !== null) {
      ev.stopPropagation();
      this.back();
    }
  };

  private read_(): void {
    this.parts_ = new Map(this.place_.parts().map((p) => [p.id, p]));
  }

  private move_(here: Here): void {
    this.here_ = here;
    this.stand_(false);
    hideHint();
    this.showTag_();
    this.fillPanel_();
    this.panel_.querySelector<HTMLElement>('[data-do], [data-back]')?.focus({ preventScroll: true });
    this.options_.onMove?.(this.here());
  }

  private size_(): number {
    const { clientWidth: w, clientHeight: h } = this.host_;

    return w > 0 && h > 0 ? w / h : 1.6;
  }

  private closeupKey_(): string {
    return JSON.stringify(this.parts_.get(this.here_.look ?? '')?.closeup ?? null);
  }

  private stand_(instant: boolean): void {
    this.aspect_ = this.size_();
    this.stoodFor_ = this.closeupKey_();
    const look = this.here_.look === null ? undefined : this.parts_.get(this.here_.look);
    const spot = this.place_.spots.find((s) => s.id === this.here_.spot);
    if (look?.closeup) {
      const { at, dir, size, room } = look.closeup;
      this.stage_.goTo(lookPose(at ?? middle(this.stage_.parts(look.id)), dir, size, this.aspect_, room), instant);
    } else if (spot) {
      this.stage_.goTo(standPose(spot.eye, spot.look, FOV, this.aspect_), instant);
    }
  }

  private moved_(): void {
    if (Math.abs(this.size_() - this.aspect_) > 0.01 && !this.stage_.isWalking()) {
      this.stand_(true);

      return;
    }
    this.placeOverlay_();
    if (this.focusNext_ !== null && !this.stage_.isWalking()) {
      const el = this.svg_.querySelector<SVGElement>(`[data-sel="${CSS.escape(this.focusNext_)}"]`);
      if (el) {
        this.focusNext_ = null;
        el.focus({ preventScroll: true });
      }
    }
  }

  private placeOverlay_(): void {
    const pose = this.stage_.pose();
    if (!pose) {
      return;
    }
    const aspect = this.size_();
    this.placed_ = placeParts({ pose, aspect, parts: this.stage_.parts }, { points: this.stage_.parts }, [...this.parts_.keys()]);
    let shapes = '';
    for (const [id, { shape, seen }] of this.placed_) {
      const part = this.parts_.get(id);
      if (part && (seen || inReach(this.place_, part, this.here_))) {
        const points = shape.kind === 'path' ? shape.points : [];
        const name = escapeHtml([part.name, part.state?.()].filter(Boolean).join(', '));
        const extra = Object.entries(part.attrs?.() ?? {}).map(([key, value]) => ` ${key}="${escapeHtml(value)}"`);
        shapes += shapeSvg({ kind: 'poly', points }, aspect, `pv-part${seen ? '' : ' is-hidden'}`, '').replace(
          '<polygon',
          `<polygon data-sel="${escapeHtml(id)}" tabindex="0" role="button" aria-label="${name}"${extra.join('')}`
        );
      }
    }
    // A shape that takes the place of another one loses the keyboard
    const focused = this.svg_.contains(document.activeElement) ? document.activeElement?.getAttribute('data-sel') : null;
    morphInto(this.svg_, `${svgOpen(aspect, 'pv-overlay')}${shapes}</svg>`);
    if (focused && document.activeElement?.getAttribute('data-sel') !== focused) this.focusNext_ = focused;
    this.showTag_();
  }

  private partOf_(el: Element | null): PickablePart | undefined {
    return this.parts_.get(el?.getAttribute('data-sel') ?? '');
  }

  private point_(el: Element | null): void {
    this.pointed_ = this.partOf_(el)?.id ?? null;
    this.stage_.highlight(this.pointed_ === null ? [] : [this.pointed_]);
    this.showTag_();
  }

  private showTag_(): void {
    const id = this.pointed_ ?? '';
    const [part, at] = [this.parts_.get(id), this.placed_.get(id)?.anchor];
    this.tag_.hidden = !part || !at || id === this.here_.look || this.stage_.isWalking();
    if (part && at) {
      this.tag_.innerHTML = `${escapeHtml(part.name)}${part.state ? `<span class="pv-tag-state">${escapeHtml(part.state())}</span>` : ''}`;
      Object.assign(this.tag_.style, { left: '0', top: `max(5rem, ${at[1] * 100}%)` });
      // Half of the label's own width, so that a long name stays whole at the edge of the picture
      const half = `${Math.ceil(this.tag_.offsetWidth / 2) + 4}px`;
      this.tag_.style.left = `clamp(${half}, ${at[0] * 100}%, calc(100% - ${half}))`;
    }
  }

  private run_(command: Command, at: ClickPoint): void {
    if (command.kind === 'run') {
      command.action.run(at);
      this.refresh();
    } else if (command.kind === 'go') {
      this.goTo(command.spot);
    } else if (command.kind === 'look') {
      this.lookAt(command.part);
    } else {
      this.back();
    }
  }

  private choose_(el: Element): void {
    const part = this.partOf_(el);
    if (!part) {
      return;
    }
    const command = clickOn(this.place_, part, this.here_);
    const box = el.getBoundingClientRect();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if (command === 'menu') {
      const request = this.menu_(el);
      if (request) PartMenu.open(request, at.x, at.y);

      return;
    }
    if (command.kind === 'go') {
      this.focusNext_ = part.id;
    }
    this.run_(command, at);
  }

  private menu_(el: Element): MenuRequest<Command> | null {
    const part = this.partOf_(el);
    const model = part ? menuOf(this.place_, part, this.here_) : null;

    return model && model.items.length > 0 ? { anchor: el, model, run: (command, at) => this.run_(command, at) } : null;
  }

  private actions_(): readonly PartAction[] {
    return this.parts_.get(this.here_.look ?? '')?.actions?.() ?? [];
  }

  private fillPanel_(): void {
    const part = this.parts_.get(this.here_.look ?? '');
    this.panel_.hidden = !part;
    const buttons = this.actions_().map(
      ({ id, label, detail, disabled, checked }) =>
        `<button type="button" data-do="${escapeHtml(id)}"${disabled ? ' disabled' : ''}${checked === undefined ? '' : ` aria-pressed="${checked}"`}>${escapeHtml(detail ? `${label} (${detail})` : label)}</button>`
    );
    const markup = part
      ? `<div><h2 class="pv-panel-name">${escapeHtml(part.name)}</h2><p class="pv-panel-state" aria-live="polite">${escapeHtml(part.state?.() ?? '')}</p></div>`
      : '<div></div>';
    if (!this.panel_.firstElementChild) {
      this.panel_.innerHTML = '<div></div><div></div><div></div>';
    }
    const [head, controls, actions] = this.panel_.children;
    morphInto(head, markup);
    if (controls.firstElementChild !== (part?.controls ?? null)) controls.replaceChildren(...(part?.controls ? [part.controls] : []));
    morphInto(actions, part ? `<div>${buttons.join('')}<button type="button" data-back>Step back</button></div>` : '<div></div>');
  }

  private press_(ev: MouseEvent): void {
    const button = (ev.target as Element).closest('button');
    const action = this.actions_().find((a) => a.id === button?.dataset.do);
    const at = { x: ev.clientX, y: ev.clientY };
    if (button?.hasAttribute('data-back')) {
      this.back();
    } else if (button && action?.confirm) {
      PartMenu.open<Command>({ anchor: button, model: { title: action.label, items: [actionItem(action)] }, run: (c, p) => this.run_(c, p) }, at.x, at.y);
    } else if (action) {
      this.run_({ kind: 'run', action }, at);
    }
  }
}
