/**
 * @file connector-view - Inspect on a connector shows the connector
 * @description A close picture docked on the result note. The note keeps the words and decides how long both stay.
 * Only shown where the site itself is drawn in 3D; everywhere else the caller's text is the whole answer. It reads
 * the answer Inspect already gave and changes nothing in the plant.
 */

import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import type { LogLine } from '@app/physical/ui/plant-actions';
import { VERB_LABELS } from '@app/physical/ui/plant-ui-helpers';
import { dockToNote, hideResultNote, showResultNote } from '@app/physical/ui/result-note';
import { Site3dStage } from '../site3d/site3d-stage';
import { type ConnectorCondition, type ConnectorType, connectorTypeOf, reportedCondition } from './connector-condition';
import type { ConnectorPose, ConnectorScene } from './connector-scene';
import './connector-view.css';

type Point = { x: number; y: number };

const WIDTH = 640;
const HEIGHT = 430;
const LEAST_HEIGHT = 180;
const GAP = 24;
const EDGE = 8;
const TURN_PER_PX = 0.008;
const TURN_PER_KEY = 0.12;
const KEYS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

/** Damage on the contacts is seen with the plug pulled; how it sits is seen with the plug where it was found */
export function firstPose(c: ConnectorCondition): ConnectorPose {
  const contacts = c.corrosion || c.moisture || c.bentPin;

  return !contacts && (c.seat === 'partial' || c.looseNut) ? 'found' : 'faces';
}

const drawnIn3d = (): boolean => {
  const stage = Site3dStage.getInstance();

  return stage.isReady('camp') || stage.isReady('post');
};

/** Shows the picture with its text. False when there is nothing to picture: the caller then does what it always did. */
export function showConnectorView(plant: PhysicalPlantManager, line: LogLine, at: Point): boolean {
  const type = line.verb === VERB_LABELS.inspect ? connectorTypeOf(plant, line.targetId) : null;
  const condition = type && reportedCondition(plant, line.targetId, line.observation);
  if (!type || !condition || !drawnIn3d()) {
    return false;
  }
  showResultNote(line, at);
  new ConnectorView(type, condition, line, at).open();

  return true;
}

class ConnectorView {
  private readonly el_ = document.createElement('div');
  private readonly picture_ = document.createElement('div');
  private readonly off_ = new AbortController();
  private readonly opener_ = document.activeElement as HTMLElement | null;
  private readonly note_: HTMLDivElement;
  private readonly host_: Element;
  private scene_: ConnectorScene | null = null;
  private pose_: ConnectorPose;
  private closed_ = false;

  constructor(
    private readonly type_: ConnectorType,
    private readonly condition_: ConnectorCondition,
    private readonly line_: LogLine,
    private readonly at_: Point
  ) {
    this.pose_ = firstPose(condition_);
    this.fill_();
    // A modal dialog is in the top layer: picture and text have to live inside it to be seen
    this.host_ = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
    this.host_.append(this.el_);
    this.note_ = dockToNote({ el: this.el_, close: () => this.close_() }, this.host_);
    this.note_.classList.add('cv-text');
  }

  open(): void {
    this.place_();
    this.listen_();
    this.draw_().catch(() => this.drop_());
  }

  private fill_(): void {
    const { target, observation } = this.line_;
    this.el_.className = 'cv-view';
    this.el_.setAttribute('role', 'group');
    this.el_.setAttribute('aria-label', `Close view: ${target}`);
    this.picture_.className = 'cv-picture';
    this.picture_.tabIndex = 0;
    this.picture_.setAttribute('role', 'img');
    this.picture_.setAttribute('aria-label', `${target}. ${observation} Arrow keys turn the view.`);
    const bar = document.createElement('div');
    bar.className = 'cv-bar';
    const hint = document.createElement('span');
    hint.className = 'cv-hint';
    hint.textContent = 'Drag to turn';
    bar.append(hint);
    if (this.condition_.seat !== 'out') {
      const joined = this.type_ === 'flange' ? 'Bolted on' : 'Plugged in';
      const buttons = (
        [
          ['found', joined],
          ['faces', 'Pulled apart'],
        ] as const
      ).map(([pose, text]) => this.button_(text, () => this.setPose_(pose), pose));
      bar.append(...buttons);
    }
    const close = this.button_('×', hideResultNote);
    close.setAttribute('aria-label', 'Close view');
    bar.append(close);
    this.el_.append(this.picture_, bar);
    this.markPose_();
  }

  private button_(text: string, run: () => void, pose?: ConnectorPose): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    if (pose) {
      button.dataset.pose = pose;
    }
    button.addEventListener('click', run);

    return button;
  }

  private markPose_(): void {
    for (const b of this.el_.querySelectorAll<HTMLElement>('[data-pose]')) {
      b.setAttribute('aria-pressed', String(b.dataset.pose === this.pose_));
    }
  }

  private setPose_(pose: ConnectorPose): void {
    this.pose_ = pose;
    this.markPose_();
    this.scene_?.setPose(pose);
  }

  private listen_(): void {
    const { signal } = this.off_;
    let from: Point | null = null;
    const pic = this.picture_;
    pic.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) {
        return;
      }
      from = { x: ev.clientX, y: ev.clientY };
      pic.setPointerCapture(ev.pointerId);
    });
    pic.addEventListener('pointermove', (ev) => {
      if (!from) {
        return;
      }
      this.scene_?.turn((ev.clientX - from.x) * TURN_PER_PX, (ev.clientY - from.y) * TURN_PER_PX);
      from = { x: ev.clientX, y: ev.clientY };
    });
    for (const end of ['pointerup', 'pointercancel']) {
      pic.addEventListener(end, () => {
        from = null;
      });
    }
    pic.addEventListener('keydown', (ev) => {
      const by = KEYS[ev.key];
      if (!by) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      this.scene_?.turn(by[0] * TURN_PER_KEY, by[1] * TURN_PER_KEY);
    });
    this.el_.addEventListener('contextmenu', (ev) => ev.preventDefault());
    // The page's own mouse handling must not see clicks on the picture
    for (const type of ['pointerdown', 'click', 'wheel']) {
      this.el_.addEventListener(type, (ev) => ev.stopPropagation(), { passive: true });
    }
    window.addEventListener('resize', () => this.place_(), { signal });
    // The first Tab goes to the picture, wherever the focus was
    window.addEventListener(
      'keydown',
      (ev) => {
        if (ev.key !== 'Tab' || this.el_.contains(document.activeElement)) {
          return;
        }
        ev.preventDefault();
        ev.stopImmediatePropagation();
        pic.focus({ preventScroll: true });
      },
      { capture: true, signal }
    );
  }

  /** Beside the part like the note alone, the note under the picture */
  private place_(): void {
    const width = Math.min(WIDTH, window.innerWidth - 2 * EDGE);
    this.note_.style.width = `${width}px`;
    const bar = (this.el_.lastElementChild as HTMLElement).offsetHeight;
    const text = this.note_.offsetHeight;
    const height = Math.max(LEAST_HEIGHT, Math.min(HEIGHT, (width * HEIGHT) / WIDTH, window.innerHeight - text - bar - 2 * EDGE));
    const whole = height + bar + text;
    // In the close-up the picture stays off the panel with the next actions
    const end = (this.host_.querySelector('#pcu-stage')?.getBoundingClientRect().right || window.innerWidth) - EDGE;
    const [after, before] = [this.at_.x + GAP, this.at_.x - GAP - width];
    const left = after + width > end && before >= EDGE ? before : Math.max(EDGE, Math.min(after, end - width));
    const top = Math.max(EDGE, Math.min(this.at_.y - whole / 2, window.innerHeight - whole - EDGE));
    this.el_.style.width = `${width}px`;
    this.picture_.style.height = `${height}px`;
    Object.assign(this.el_.style, { left: `${left}px`, top: `${top}px` });
    Object.assign(this.note_.style, { left: `${left}px`, top: `${top + height + bar + 1}px` });
    this.scene_?.resize(width - 2, height);
  }

  private async draw_(): Promise<void> {
    const { ConnectorScene } = await import('./connector-scene');
    // The frame and the words are on the screen before the picture is worked out
    await new Promise((done) => setTimeout(done, 30));
    if (this.closed_) {
      return;
    }
    const scene = ConnectorScene.create();
    if (!scene) {
      this.drop_();

      return;
    }
    try {
      scene.resize(this.picture_.clientWidth, this.picture_.clientHeight);
      await scene.show(this.type_, this.condition_, this.pose_);
    } catch (error) {
      scene.dispose();
      throw error;
    }
    if (this.closed_) {
      scene.dispose();

      return;
    }
    this.scene_ = scene;
    scene.setPose(this.pose_);
    scene.canvas.addEventListener('webglcontextlost', () => this.drop_(), { signal: this.off_.signal });
    this.picture_.append(scene.canvas);
    this.place_();
  }

  /** No picture after all: the words stay, as they would without 3D */
  private drop_(): void {
    if (!this.closed_) {
      showResultNote(this.line_, this.at_);
    }
  }

  private close_(): void {
    if (this.closed_) {
      return;
    }
    this.closed_ = true;
    this.off_.abort();
    const hadFocus = this.el_.contains(document.activeElement);
    this.scene_?.dispose();
    this.scene_ = null;
    this.el_.remove();
    this.note_.classList.remove('cv-text');
    this.note_.style.width = '';
    if (hadFocus && this.opener_?.isConnected) {
      this.opener_.focus({ preventScroll: true });
    }
  }
}
