import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { displayScale } from '@app/game-menu/display-viewport';
import { arrowTurn, type KnobAccess, setAttributeIfChanged } from './knob-access';
import './continuous-rotary-knob.css';

/**
 * A knob without end stops that reports how far it was turned. Mouse: drag or wheel. Keyboard: the arrow keys
 * turn it one step (the same as one wheel notch), Page Up and Page Down ten steps, Shift with an arrow key a
 * tenth of a step. It has no smallest or largest value, so its role is spinbutton and not slider.
 */
export class ContinuousRotaryKnob {
  protected html_: string;
  private readonly uniqueId: string;
  private dom_?: HTMLInputElement;
  private angle: number = 0; // Continuous angle, can go beyond 360°
  private isDragging: boolean = false;
  private readonly boundDragMove_ = this.onDragMove.bind(this);
  private readonly boundDragEnd_ = this.onDragEnd.bind(this);
  private startY: number = 0;
  private startAngle: number = 0;
  private readonly step: number;
  private callback?: (delta: number) => void;
  private totalRotations: number = 0;
  valueOverride?: string;

  private readonly access_: KnobAccess;

  constructor(uniqueId: string, initialAngle: number = 0, step: number = 1, callback?: (delta: number) => void, valueOverride?: string, access: KnobAccess = { label: 'Knob' }) {
    this.access_ = access;
    this.uniqueId = uniqueId;
    this.angle = initialAngle;
    this.step = step;
    this.callback = callback;
    this.valueOverride = valueOverride;

    this.html_ = html`
      <div class="continuous-rotary-knob" id="${uniqueId}" role="spinbutton" tabindex="0" aria-label="${access.label}"
        aria-valuenow="${initialAngle}" aria-valuetext="${this.formatRotations()}">
        <div class="knob-body">
          <div class="knob-indicator"></div>
        </div>
        <div class="knob-value">${this.valueOverride ?? this.formatRotations()}</div>
      </div>
    `;

    const container = document.createElement('div');
    container.className = 'continuous-rotary-knob-container';
    container.innerHTML = this.html_;

    EventBus.getInstance().on(Events.DOM_READY, this.onDomReady_.bind(this));
  }

  private onDomReady_(): void {
    this.dom_ ??= qs(`#${this.uniqueId}`);
    const knobBody = qs('.knob-body', this.dom);

    knobBody.addEventListener('mousedown', this.onDragStart.bind(this));

    knobBody.addEventListener('wheel', this.onWheel_.bind(this), { passive: false });

    this.dom.addEventListener('keydown', this.onKeyDown_);
    // The setting that the knob changes may be another one since the last time
    this.dom.addEventListener('focus', this.speakValue_);
    this.speakValue_();
  }

  private readonly onKeyDown_ = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const turn = arrowTurn(e.key);
    if (turn) this.turnBy_(turn * (e.shiftKey ? this.step / 10 : this.step));
    else if (e.key === 'PageUp') this.turnBy_(10 * this.step);
    else if (e.key === 'PageDown') this.turnBy_(-10 * this.step);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  /** Turn by exactly this much; a drag or the wheel stops on whole steps only */
  private turnBy_(delta: number): void {
    this.sync(Number((this.angle + delta).toFixed(3)));
    this.callback?.(delta);
    this.speakValue_();
  }

  private readonly speakValue_ = (): void => {
    setAttributeIfChanged(this.dom, 'aria-valuenow', String(this.angle));
    setAttributeIfChanged(this.dom, 'aria-valuetext', this.access_.valueText?.() ?? this.formatRotations());
  };

  private onDragStart(e: MouseEvent): void {
    this.isDragging = true;
    // Only while the knob is held: a listener that stays keeps the knob and its whole page alive after the mission
    document.addEventListener('mousemove', this.boundDragMove_);
    document.addEventListener('mouseup', this.boundDragEnd_);
    this.startY = e.clientY;
    this.startAngle = this.angle;
    e.preventDefault();
  }

  private onDragMove(e: MouseEvent): void {
    if (!this.isDragging) return;

    const scale = displayScale();
    const deltaY = (this.startY - e.clientY) / scale;
    const rect = this.dom.getBoundingClientRect();
    const deltaX = (e.clientX - (rect.left + rect.width / 2)) / scale;

    // Combine vertical and horizontal movement: up/right increases, down/left decreases
    const movement = deltaY + deltaX;
    const deltaAngle = (movement / 100) * 360; // 100px = full rotation

    this.setAngle_(this.startAngle + deltaAngle);
  }

  private onDragEnd(): void {
    this.isDragging = false;
    document.removeEventListener('mousemove', this.boundDragMove_);
    document.removeEventListener('mouseup', this.boundDragEnd_);
  }

  private onWheel_(e: WheelEvent): void {
    e.preventDefault();
    const delta = -Math.sign(e.deltaY) * this.step;

    this.setAngle_(this.angle + delta);
  }

  private setAngle_(newAngle: number): void {
    const oldAngle = this.angle;
    this.angle = Math.round(newAngle / this.step) * this.step;

    const delta = this.angle - oldAngle;

    // Update total rotations for display
    this.totalRotations = Math.floor(this.angle / 360);

    this.updateDisplay();

    if (this.callback && delta !== 0) {
      this.callback(delta);
    }
    this.speakValue_();
  }

  private formatRotations(): string {
    const normalizedAngle = ((this.angle % 360) + 360) % 360;
    if (this.totalRotations === 0) {
      return `${normalizedAngle.toFixed(0)}°`;
    }
    return `${this.totalRotations > 0 ? '+' : ''}${this.totalRotations}×${normalizedAngle.toFixed(0)}°`;
  }

  updateDisplay(): void {
    const displayAngle = this.angle % 360;
    qs('.knob-body', this.dom).style.transform = `rotate(${displayAngle}deg)`;
    const text = this.valueOverride ?? this.formatRotations();
    const label = qs('.knob-value', this.dom);
    // Called every frame: writing the same words again would still style the page
    if (label.textContent !== text) label.textContent = text;
    this.speakValue_();
  }

  getAngle(): number {
    return this.angle;
  }

  getTotalRotations(): number {
    return this.totalRotations;
  }

  reset(): void {
    this.setAngle_(0);
  }

  get html(): string {
    return this.html_;
  }

  get dom(): HTMLInputElement {
    this.dom_ ??= qs(`#${this.uniqueId}`);
    return this.dom_;
  }

  /**
   * Sync the knob display to match an externally-set angle.
   * Does NOT trigger callback - this is for updating the visual
   * to match state that was set elsewhere.
   */
  sync(newAngle: number): void {
    this.angle = newAngle;
    this.totalRotations = Math.floor(this.angle / 360);
    this.updateDisplay();
  }

  static create(id: string, initialAngle: number = 0, step: number = 1, callback?: (delta: number) => void, valueOverride?: string, access?: KnobAccess): ContinuousRotaryKnob {
    return new ContinuousRotaryKnob(id, initialAngle, step, callback, valueOverride, access);
  }
}
